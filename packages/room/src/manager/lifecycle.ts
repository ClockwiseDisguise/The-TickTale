import type { AccountId, GameId, GameViewer, RoomId } from '@ticktale/core';
import { roomAdminSummary, type RoomAdministration } from '../administration.js';
import type { ChatLog } from '../chat-log.js';
import { createRoomCommandQueue } from '../command-queue.js';
import { reconcileLobby } from '../table/roster.js';
import { RoomError } from '../errors.js';
import type { FinishedGamePlayer } from '../game-outcome.js';
import type { GameSession } from '../game-session.js';
import { createRoomInvitations } from '../invitations.js';
import { assertRoomCode, expireGuests, isHumanStoryteller, readRoomTime, requireHost, requireMember } from '../lobby.js';
import { assertRoomAction, transitionRoom, type RoomTransition } from '../room-state.js';
import { cloneRoom, roomView, type Room, type RoomActor, type RoomMember, type RoomView } from '../room.js';
import type { RoomManager, RoomManagerDeps, RoomOperation } from './types.js';

/** finished 房间从终局起保留的时长；到期由宿主调用 reclaimFinishedRooms 回收记录与会话。 */
const DEFAULT_FINISHED_ROOM_TTL_MS = 30 * 60_000;
const FINISHED_SWEEP_RETRY_MS = 60_000;

type Maintenance = Pick<RoomManager, 'close' | 'abort' | 'reclaimFinishedRooms' | 'reclaimExpiredGuests' | 'drain' | 'dispose'>;
type LifecycleDeps = Pick<RoomManagerDeps,
  'queue' | 'inviteToken' | 'finishedRoomTtlMs' | 'onChange' | 'onRoomDisposed' | 'repository' | 'liveStorytelling' |
  'now' | 'onGameFinished' | 'onRoomEnded' | 'flushArchive'>;
type RoomMutation = (draft: Room, now: number) => boolean | 'discard' | Promise<boolean>;
export type RoomTransactions = ReturnType<typeof createRoomLifecycle>['rooms'];
export type RoomSessions = ReturnType<typeof createRoomLifecycle>['games'];

/** 从已认证的房间成员推导视角，快照、日志和决策共用。 */
export function gameViewer(room: Room, member: RoomMember): GameViewer {
  if (isHumanStoryteller(room, member.accountId)) return { kind: 'storyteller' };
  return member.seat === null ? { kind: 'spectator' } : { kind: 'player', seat: member.seat };
}

/** 受理前失败时同时拒绝 accepted 与 completed。只有占用房间写入权的操作参与 drain。 */
export function roomOperation<T>(start: (accept: (gameId: GameId) => void) => Promise<T>,
  tracked?: Set<Promise<unknown>>): RoomOperation<T> {
  let accept!: (value: { gameId: GameId }) => void;
  let reject!: (cause: unknown) => void;
  const accepted = new Promise<{ gameId: GameId }>((resolve, fail) => { accept = resolve; reject = fail; });
  const completed = start(gameId => accept({ gameId }));
  void accepted.catch(() => undefined);
  if (tracked) {
    tracked.add(completed);
    void completed.then(() => tracked.delete(completed), error => { tracked.delete(completed); reject(error); });
  } else {
    void completed.catch(reject);
  }
  return { accepted, completed };
}

/** 房间写队列、进程内会话及回收策略只在此处持有，调用方通过注册与回收操作变更会话。 */
export function createRoomLifecycle(deps: LifecycleDeps) {
  const queue = deps.queue ?? createRoomCommandQueue();
  const waitingRoom = createRoomCommandQueue();
  const invitations = createRoomInvitations(deps.inviteToken);
  const sessions = new Map<RoomId, GameSession>();
  const initialRoster = new WeakMap<GameSession, { members: Room['members']; starter: RoomActor }>();
  /** 聊天记录按房间保存：房间存在即可聊，不依赖对局会话。 */
  const chats = new Map<RoomId, ChatLog>();
  const writers = new Set<RoomId>();
  const operations = new Set<Promise<unknown>>();
  let disposed = false;
  const finishedRoomTtlMs = deps.finishedRoomTtlMs ?? DEFAULT_FINISHED_ROOM_TTL_MS;
  if (!Number.isSafeInteger(finishedRoomTtlMs) || finishedRoomTtlMs <= 0) {
    throw new RoomError('invalid-configuration', 'finished room ttl must be a positive integer');
  }
  /** 最早到期的 finished 房间；回收调用没有到期房间时只比较这个时刻，不扫库。 */
  let nextReclaimAt = Number.POSITIVE_INFINITY;
  /** 持久化仓储可能带着上个进程终局的房间，首次回收调用必须先与仓库对齐。 */
  let reclaimAligned = false;
  let sweeping = false;
  const notify = (id: RoomId) => deps.onChange?.(id);
  /** 生命周期钩子是宿主清理，不能让已提交的房间迁移因清理失败而回滚。 */
  const runHook = (hook: (() => void) | undefined): void => {
    try { hook?.(); } catch { /* 清理失败由宿主记录；房间结果保持不变 */ }
  };
  const disposeRoom = (id: RoomId, gameId: GameId): void => runHook(() => deps.onRoomDisposed?.(id, gameId));

  function operate<T>(id: RoomId, action: (accept: (gameId: GameId) => void) => Promise<T>): RoomOperation<T> {
    return roomOperation<T>(accept => {
      const pending = !disposed && (sessions.get(id)?.pending.length ?? 0) > 0;
      if (disposed || writers.has(id) || pending) {
        return Promise.reject(new RoomError(disposed ? 'invalid-game' : pending ? 'decision-pending' : 'game-busy', 'room writer is unavailable'));
      }
      // 在首次异步读取前预留写入权，不能把另一个意图静默排在等待决策的引擎命令后面。
      writers.add(id);
      return queue.run(id, async () => {
        if (disposed) throw new RoomError('invalid-game', 'manager is disposed');
        return action(accept);
      }).finally(() => { writers.delete(id); notify(id); });
    }, operations);
  }

  const find = async (id: RoomId): Promise<Room> => {
    assertRoomCode(id);
    const room = await deps.repository.find(id);
    if (!room) throw new RoomError('room-not-found', 'room does not exist');
    if (deps.liveStorytelling) {
      const { memberName } = deps.liveStorytelling;
      room.members = room.members.map(member => ({ ...member, displayName: memberName(member.accountId) ?? member.displayName }));
    }
    return room;
  };
  const loadLobby = async (id: RoomId): Promise<Room> => {
    const room = await find(id);
    assertRoomAction(room, 'lobby');
    return room;
  };
  const loadReadable = async (id: RoomId): Promise<Room> => {
    const room = await find(id);
    assertRoomAction(room, 'read');
    return room;
  };
  /**
   * 关闭入口的门禁与迁移同源：非进行中房间沿用 `close` 的状态校验；
   * `playing` 只有在对局无法继续时才走 `reclaim`——会话已缺失（首夜回滚
   * 保存失败），或网关已封（终局落库失败后引擎已结束）。两种情况都必须
   * 留回收出口，否则房间永远关不掉。
   */
  const closableTransition = (room: Room, id: RoomId): RoomTransition => {
    if (room.status !== 'playing') {
      assertRoomAction(room, 'close');
      return 'close';
    }
    const session = sessions.get(id);
    if (session && !session.closed) {
      throw new RoomError('room-started', 'finish the game before closing the room');
    }
    return 'reclaim';
  };
  const loadClosable = async (id: RoomId): Promise<Room> => {
    const room = await find(id);
    closableTransition(room, id);
    return room;
  };
  const stamp = (draft: Room, current: Room, now: number): void => {
    if (!Number.isSafeInteger(current.version + 1)) throw new RoomError('invalid-configuration', 'room version exhausted');
    draft.version = current.version + 1;
    draft.updatedAt = Math.max(now, current.updatedAt);
  };
  const changeIn = async (
    load: (id: RoomId) => Promise<Room>,
    id: RoomId,
    mutate: RoomMutation,
    afterSave?: () => void,
    membershipOnly = false,
  ): Promise<RoomView> => {
    // Reject against authoritative state before joining a writer that may be
    // suspended on a decision. A reserved startup may not have saved playing yet.
    const observed = await load(id);
    // An engine command can suspend on a human decision. Only unseated membership
    // and applications can use the separate queue, never a live table mutation.
    const waiting = membershipOnly && observed.status === 'playing' && sessions.get(id)?.initialized;
    if (!waiting && writers.has(id)) throw new RoomError('game-busy', 'room writer is unavailable');
    const write = async () => {
      const current = await load(id);
      if (waiting && current.status !== 'playing') throw new RoomError('game-ended', 'game has ended');
      if (current.instanceId !== observed.instanceId) throw new RoomError('room-not-found', 'room has been replaced');
      const draft = cloneRoom(current);
      const now = Math.max(readRoomTime(deps.now), current.updatedAt);
      const outcome = await mutate(draft, now);
      if (outcome === false) return roomView(current);
      // 删除不落库，版本与更新时间都不推进；返回的视图仍带回收后的状态。
      if (outcome === 'discard') {
        if (!await deps.repository.delete(current.id, current.version)) {
          // 后台清扫不走房间队列，可能已抢先删除；记录消失等同解散成功。
          if (await deps.repository.find(current.id)) {
            throw new RoomError('version-conflict', 'room changed; reload before retrying');
          }
        }
        releaseRoomState(current.id);
        notify(id);
        return roomView(draft);
      }
      reconcileLobby(current, draft);
      stamp(draft, current, now);
      if (draft.keyHash !== current.keyHash) draft.keyVersion = draft.version;
      if (!await deps.repository.save(draft, current.version)) {
        throw new RoomError('version-conflict', 'room changed; reload before retrying');
      }
      // 只在提交后撤销，失败的改密钥或转让不会影响已发链接。
      if (draft.linksEnabled === false) invitations.revoke(id);
      else if (draft.hostId !== current.hostId || draft.keyHash !== current.keyHash) invitations.revoke(id, true);
      afterSave?.();
      notify(id);
      return roomView(draft);
    };
    if (waiting) return waitingRoom.run(id, write);
    return queue.run(id, () => observed.status === 'playing' ? waitingRoom.run(id, write) : write());
  };
  const change = (id: RoomId, mutate: RoomMutation): Promise<RoomView> =>
    changeIn(loadLobby, id, mutate);

  const loadSession = async (id: RoomId, actorId: AccountId) => {
    const expected = sessions.get(id);
    const room = await find(id);
    assertRoomAction(room, 'read');
    const member = requireMember(room, actorId);
    const session = sessions.get(id);
    if (disposed || expected !== session) throw new RoomError('game-not-started', 'session changed during lookup');
    if (!session) throw new RoomError('game-not-started', 'no game session is attached to this room');
    session.syncMembers(room.members);
    return { room, member, session, viewer: gameViewer(room, member) };
  };

  function register(session: GameSession, members: Room['members'], starter: RoomActor) {
    sessions.set(session.roomId, session);
    initialRoster.set(session, { members, starter });
  }
  const releaseRoomState = (id: RoomId): void => {
    chats.delete(id);
    invitations.revoke(id);
  };
  /** 释放会话并关闭仍在等待的决策。已结算的会话可安全重复关闭网关。 */
  const reclaimSession = (id: RoomId): void => {
    const session = sessions.get(id);
    if (!session) return;
    sessions.delete(id);
    try { session.close(); }
    finally { disposeRoom(id, session.gameId); }
  };
  // 写队列可能正等待玩家或说书人决策。先按版本删除，只有删除成功才能打断会话，
  // 这样并发结算、房主变化或删除失败时不会破坏仍有效的房间。
  const discardPlayingRoom = async ({ id, version }: Room): Promise<boolean> => {
    const gameId = sessions.get(id)?.gameId;
    if (!await deps.repository.delete(id, version)) return false;
    try { reclaimSession(id); }
    finally {
      releaseRoomState(id);
      notify(id);
      if (gameId) await deps.flushArchive?.(gameId);
    }
    return true;
  };
  /**
   * 按终局时间回收 finished 房间：客户端不会可靠地发送离开，所以不依赖任何
   * 前端动作。删除走版本 CAS；与房主解散/管理员关闭并发时由 CAS 决出唯一赢家。
   */
  const sweepFinishedRooms = async (at: number): Promise<void> => {
    if (sweeping || disposed) return;
    sweeping = true;
    const previous = nextReclaimAt;
    // 扫描期间若有房间终局，它会写入自己的期限；先清空，结束时取较小值。
    nextReclaimAt = Number.POSITIVE_INFINITY;
    let next = Number.POSITIVE_INFINITY;
    let completed = false;
    try {
      for (const room of await deps.repository.list()) {
        if (room.status !== 'finished') continue;
        const due = room.updatedAt + finishedRoomTtlMs;
        if (due > at) { next = Math.min(next, due); continue; }
        if (await deps.repository.delete(room.id, room.version)) {
          reclaimSession(room.id);
          releaseRoomState(room.id);
          notify(room.id);
          continue;
        }
        const latest = await deps.repository.find(room.id);
        if (latest?.status === 'finished') next = Math.min(next, latest.updatedAt + finishedRoomTtlMs);
      }
      completed = true;
    } finally {
      nextReclaimAt = completed ? Math.min(nextReclaimAt, next) : Math.min(previous, nextReclaimAt);
      reclaimAligned = true;
      sweeping = false;
    }
  };
  const finishRoom = async (id: RoomId, session: GameSession): Promise<RoomView> => {
    const verdict = session.state.verdict;
    if (deps.onGameFinished && !verdict) throw new RoomError('invalid-game', 'ended game has no verdict');
    // A late application must not race the final save and leave an ended session in a playing room.
    const { latest, draft, endedAt } = await waitingRoom.run(id, async () => {
      const latest = await find(id);
      const draft = cloneRoom(latest);
      transitionRoom(draft, 'finish');
      if (draft.table) {
        draft.table.requests = [];
        delete draft.table.exile;
      }
      const endedAt = Math.max(readRoomTime(deps.now), latest.updatedAt);
      stamp(draft, latest, endedAt);
      if (!await deps.repository.save(draft, latest.version)) throw new RoomError('version-conflict', 'room changed; reload before retrying');
      return { latest, draft, endedAt };
    });
    nextReclaimAt = Math.min(nextReclaimAt, endedAt + finishedRoomTtlMs);
    notify(id);
    // 先停掉在途模型请求，再交给宿主落战绩；清理失败不能让已提交的终局回滚。
    runHook(() => deps.onRoomEnded?.(id, session.gameId));
    if (deps.onGameFinished && verdict) {
      const players = session.state.players.flatMap<FinishedGamePlayer>(player => {
        const member = player.seat > latest.seatCount ? latest.members.find(candidate => candidate.seat === player.seat)
          : initialRoster.get(session)?.members.find(candidate => candidate.seat === player.seat);
        return member ? [{
          accountId: member.accountId,
          ...(member.ai ? { ai: true as const } : {}),
          seat: player.seat,
          displayName: member.displayName,
          role: player.role,
          alignment: player.alignment,
          won: verdict.playerVerdicts?.[player.seat] === undefined ? player.alignment === verdict.winner : verdict.playerVerdicts[player.seat] === 'win',
          alive: player.alive,
        }] : [];
      });
      await deps.onGameFinished({
        gameId: session.state.gameId,
        winner: verdict.winner,
        reason: verdict.reason,
        revealed: session.state.journal.revealed,
        endedAt,
        players,
        journal: [...session.state.journal.entries],
      });
    }
    return roomView(draft);
  };
  const rollbackStart = (id: RoomId, playing: Room): Promise<void> => waitingRoom.run(id, async () => {
    try {
      const stored = await deps.repository.find(id);
      if (!stored || stored.instanceId !== playing.instanceId || stored.status !== 'playing') return;
      const draft = cloneRoom(stored);
      transitionRoom(draft, 'rollback');
      stamp(draft, stored, Math.max(readRoomTime(deps.now), stored.updatedAt));
      if (await deps.repository.save(draft, stored.version)) notify(id);
    } catch {
      // 回滚失败不能覆盖首夜失败本身；房间留在 playing 时会话缺失可被宿主发现。
    }
  });

  const isGameRunning = (id: RoomId): boolean => {
    const session = sessions.get(id);
    return session !== undefined && !session.closed;
  };
  const administration: RoomAdministration = {
    async listAll(input = {}) {
      const offset = input.offset ?? 0;
      const limit = input.limit ?? 20;
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new RoomError('invalid-room', 'invalid room list range');
      }
      const needle = input.query?.trim().toLowerCase();
      const overview = { guests: 0, mixed: 0, ai: 0, playing: 0, members: 0 };
      const rooms = (await deps.repository.list())
        .filter((room) => input.status === undefined || room.status === input.status)
        .filter(room => {
          const guests = room.members.some(member => member.guest);
          const mixed = guests && room.members.some(member => !member.guest && !member.ai);
          const ai = room.storyteller.kind === 'ai' || room.members.some(member => member.ai);
          if (input.kind === 'guest' && !guests || input.kind === 'account' && guests || input.kind === 'ai' && !ai
            || input.kind === 'mixed' && !mixed || input.kind === 'guest-only' && (!guests || mixed)) return false;
          if (needle && ![room.id, room.title, room.script?.name, ...room.members.map(member => member.displayName)]
            .some(value => value?.toLowerCase().includes(needle))) return false;
          if (guests) overview.guests++;
          if (mixed) overview.mixed++;
          if (ai) overview.ai++;
          if (room.status === 'playing') overview.playing++;
          overview.members += room.members.length;
          return true;
        })
        .sort((left, right) => right.updatedAt - left.updatedAt || right.createdAt - left.createdAt
          || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
      return {
        rooms: rooms.slice(offset, offset + limit)
          .map(room => {
            const session = sessions.get(room.id);
            return { ...roomAdminSummary(room, room.status === 'playing' && isGameRunning(room.id), session?.gameId,
              session && initialRoster.get(session)?.starter.displayName), ...deps.repository.adminInfo?.(room) };
          }),
        total: rooms.length, overview,
      };
    },
    async forceClose(id, instanceId) {
      let latest = await find(id);
      const generation = latest.instanceId;
      if (instanceId !== undefined && deps.repository.adminInfo?.(latest)?.instanceId !== instanceId) {
        throw new RoomError('room-not-found', 'room has been replaced');
      }
      const gameId = sessions.get(id)?.gameId;
      // 先封会话：未决决策被拒绝、挂起命令失败退出。关闭不等写入器释放，
      // 直接靠版本 CAS 删除；写入器后续保存会因记录已消失而失败。
      reclaimSession(id);
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const draft = cloneRoom(latest);
        transitionRoom(draft, latest.status === 'playing' ? 'reclaim' : 'close');
        draft.members = [];
        if (await deps.repository.delete(latest.id, latest.version)) {
          notify(id);
          reclaimSession(id);
          releaseRoomState(id);
          if (gameId) await deps.flushArchive?.(gameId);
          return roomAdminSummary(draft, false);
        }
        latest = await find(id);
        if (latest.instanceId !== generation) throw new RoomError('room-not-found', 'room has been replaced');
      }
      throw new RoomError('version-conflict', 'room changed; reload before retrying');
    },
  };

  const maintenance: Maintenance = {
    async abort(id, actorId, gameId) {
      const session = sessions.get(id);
      const room = await find(id);
      requireHost(room, actorId);
      assertRoomAction(room, 'game');
      if (disposed || !session || session !== sessions.get(id) || session.gameId !== gameId) {
        throw new RoomError('invalid-game', 'game changed before abort');
      }
      if (session.lifecycle === 'ended') throw new RoomError('game-ended', 'game has ended');
      const draft = cloneRoom(room);
      transitionRoom(draft, 'reclaim');
      draft.members = [];
      if (!await discardPlayingRoom(room)) {
        throw new RoomError('version-conflict', 'room changed; reload before retrying');
      }
      return roomView(draft);
    },
    async close(id, actorId) {
      const gameId = sessions.get(id)?.gameId;
      const view = await changeIn(loadClosable, id, (room) => {
        requireHost(room, actorId);
        transitionRoom(room, closableTransition(room, id));
        room.members = [];
        return 'discard';
      });
      reclaimSession(id);
      if (gameId) await deps.flushArchive?.(gameId);
      return view;
    },
    async reclaimFinishedRooms() {
      if (disposed || sweeping) return;
      let at: number;
      // 宿主定时调用不接错误：时钟非法时跳过本轮，不能让这里产生未处理的 rejection。
      try { at = readRoomTime(deps.now); } catch { return; }
      // 首次调用先与仓库对齐；之后没有到期房间时直接返回，不读仓库。
      if (reclaimAligned && at < nextReclaimAt) return;
      try { await sweepFinishedRooms(at); }
      catch { nextReclaimAt = Math.min(nextReclaimAt, at + FINISHED_SWEEP_RETRY_MS); }
    },
    async reclaimExpiredGuests(isLive) {
      if (disposed) return;
      for (const snapshot of await deps.repository.list()) {
        if (snapshot.status !== 'lobby' && snapshot.status !== 'playing') continue;
        const expired = new Set(snapshot.members.filter(m => m.guest && !isLive(m.accountId)).map(m => m.accountId));
        if (!expired.size) continue;
        const room = await deps.repository.find(snapshot.id);
        if (!room || room.instanceId !== snapshot.instanceId) continue;
        // 已开局且失去唯一说书人或所有真人时，中止对局并解散房间。
        if (room.status === 'playing' && (room.members.every(m => m.ai || expired.has(m.accountId))
          || (room.storyteller.kind === 'human' && expired.has(room.storyteller.accountId)))) {
          await discardPlayingRoom(room);
          continue;
        }
        try {
          await changeIn(find, room.id, draft => expireGuests(draft, expired));
        } catch (error) {
          // 已解散、正在开局或并发修改时，下轮按最新房间状态再处理。
          if (!(error instanceof RoomError && ['room-not-found', 'game-busy', 'version-conflict'].includes(error.code))) throw error;
        }
      }
    },
    async drain() { await Promise.allSettled(operations); },
    dispose() {
      disposed = true;
      const owned = [...sessions.keys()];
      const failures: unknown[] = [];
      for (const id of owned) {
        try { reclaimSession(id); } catch (cause) { failures.push(cause); }
      }
      chats.clear();
      invitations.clear();
      // Attempt every cleanup before reporting a host gateway
      // failure, so another room's pending automation cannot outlive disposal.
      if (failures.length === 1) throw failures[0];
      if (failures.length > 1) throw new AggregateError(failures, 'game session cleanup failed');
    },
  };

  return {
    rooms: { find, loadLobby, loadReadable, change, changeIn, queue, stamp, notify,
      writing: (id: RoomId) => writers.has(id) },
    games: {
      get disposed() { return disposed; },
      get sessions(): ReadonlyMap<RoomId, GameSession> { return sessions; },
      loadSession, operate, register, reclaimSession, finishRoom, rollbackStart,
    },
    administration, maintenance, invitations, chats,
  };
}
