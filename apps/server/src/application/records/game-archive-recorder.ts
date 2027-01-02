import { randomUUID } from 'node:crypto';
import type {
  GameDepth,
  GameDeal, GameArchiveActor, GameArchiveEventInput, GameArchiveEventPayload, GameArchiveParticipantUpdate, GameArchiveRepository, GameArchiveStart, GameArchiveUpdate, GameInterruptionReason,
} from '@ticktale/accounts';
import type { AccountId, GameId, JournalEntry } from '@ticktale/core';
import type { FinishedGame, RoomArchiveObserver, RoomChatEvent, RoomView } from '@ticktale/room';
import { roundLabel } from './activity-labels.js';
import type { Logger } from '../../infrastructure/logger.js';

type Simulator = { readonly id: string; readonly displayName: string; readonly live?: boolean;
  readonly guest?: boolean; restoring?(): boolean };
type PlayerSnapshot = Omit<GameArchiveParticipantUpdate, 'won'>;

function actors(room: RoomView, simulator?: Simulator): GameArchiveActor[] {
  const players = room.members.filter(member => member.seat !== null);
  const participants: GameArchiveActor[] = players.map(member => {
    const simulated = simulator && member.accountId !== simulator.id;
    const actorType = member.ai ? 'ai' : simulated ? 'simulated' : 'human';
    return { actorId: member.accountId, kind: 'player', actorType, accountId: actorType === 'human' ? member.accountId : null,
      seat: member.seat, displayName: member.displayName };
  });
  const storyteller = room.storyteller;
  const humanId = storyteller.kind === 'human' ? storyteller.accountId : null;
  participants.push({ actorId: humanId ?? 'storyteller', kind: 'storyteller', actorType: storyteller.kind,
    accountId: humanId, seat: null, displayName: humanId ? room.members.find(member => member.accountId === humanId)!.displayName : 'AI 说书人' });
  if (simulator && !participants.some(actor => actor.accountId === simulator.id)) {
    participants.push({ actorId: simulator.id, kind: 'controller', actorType: 'human', accountId: simulator.id as AccountId,
      seat: null, displayName: simulator.displayName });
  }
  return participants;
}

export function createGameArchiveRecorder(repository: GameArchiveRepository, recordingNow: () => number, logger: Logger,
  simulator?: Simulator, guestAdmission?: (id: string, gameId: string) => string | undefined) {
  type Recording = {
    guestArchive: boolean;
    seatOwners: Map<number, string>;
    accounts: Set<AccountId>;
    orders: Map<string, number>;
    players: Map<number, PlayerSnapshot>;
    seats: number;
    depth: GameDepth;
    rewind?: GameArchiveEventInput[];
    finished: boolean;
    progress?: string;
  };
  const active = new Map<GameId, Recording>();
  const tails = new Map<GameId, Promise<void>>();
  const missing = new Set<GameId>();
  const terminalRepairs = new Map<() => Promise<void>, GameId>();
  let rewindNextStart = false;
  let disposalReason: GameInterruptionReason | 'preserve' | undefined = simulator ? 'server-restart' : undefined;

  function track(gameId: GameId, task: Promise<void>) {
    tails.set(gameId, task);
    const clear = () => { if (tails.get(gameId) === task) tails.delete(gameId); };
    void task.then(clear, clear);
    return task;
  }

  async function retry(write: () => Promise<void>) {
    for (let attempt = 1; ; attempt++) {
      try { await write(); return; } catch {
        if (attempt === 3) throw new Error('archive storage unavailable');
      }
    }
  }
  async function register(input: GameArchiveStart) {
    const { gameId } = input;
    try { await retry(() => repository.start(input)); } catch {
      active.delete(gameId);
      const endedAt = recordingNow();
      // A rejected write may already have committed. Roll back only a row that exists.
      const reconcile = async () => {
        const row = await repository.detail({ kind: 'admin' }, gameId);
        if (row?.status === 'running') await repository.update(gameId, { status: 'interrupted', endedAt, interruptionReason: 'error' });
        terminalRepairs.delete(reconcile);
      };
      terminalRepairs.set(reconcile, gameId);
      try { await retry(reconcile); } catch { /* A later flush will retry reconciliation. */ }
      logger.error('game archive registration failed (game ' + gameId + ')');
      throw new Error('game archive registration failed');
    }
  }

  function enqueue(gameId: GameId, write: () => Promise<void>) {
    const previous = tails.get(gameId) ?? Promise.resolve();
    return track(gameId, previous.then(async () => {
      try { await retry(write); } catch {
        logger.error('game archive write failed (game ' + gameId + ')');
        missing.add(gameId);
      }
      if (missing.has(gameId)) {
        try { await retry(() => repository.update(gameId, { incomplete: true })); missing.delete(gameId); }
        catch { logger.error('game archive incomplete marker pending (game ' + gameId + ')'); }
      }
    }, () => { /* Initial registration failed and the room rolled back. */ }));
  }

  function terminal(gameId: GameId, changes: GameArchiveUpdate) {
    const save = async () => {
      terminalRepairs.set(save, gameId);
      await repository.update(gameId, changes);
      terminalRepairs.delete(save);
    };
    return enqueue(gameId, save);
  }

  function progress(id: string, label: string, manual = false) {
    const gameId = id as GameId;
    const record = active.get(gameId);
    if (!record || record.rewind || (!manual && record.progress === label) || simulator?.restoring?.()) return;
    record.progress = label;
    const update = { progress: label, ...(manual && { action: { at: recordingNow(), key: randomUUID() } }) };
    return enqueue(gameId, () => repository.update(gameId, update));
  }

  function order(record: Recording, id: string) {
    let position = record.orders.get(id);
    if (position === undefined) { position = record.orders.size + 1; record.orders.set(id, position); }
    return position;
  }
  const payload = (entry: JournalEntry): GameArchiveEventPayload => ({ kind: 'journal', entry });
  const observer: RoomArchiveObserver = {
    admitted(gameId, admission) {
      const record = active.get(gameId);
      if (simulator || !record || record.finished) return;
      const { accountId, seat, guest } = admission;
      record.guestArchive ||= !!guest;
      record.accounts.add(accountId);
      record.seatOwners.set(seat, accountId);
      record.players.delete(seat);
      // Write participation before the new occupant's private delivery is queued.
      const guestCode = guest ? guestAdmission?.(accountId, gameId) : undefined;
      void enqueue(gameId, () => repository.update(gameId, { admission: { ...admission, guestCode } }));
    },
    interrupted: gameId => interrupt(gameId, 'error'),
    journal(gameId, entries) {
      const record = active.get(gameId);
      if (!record) return;
      // 只处理事件首次入档。重放从空摘要重建，撤销时用最终分支替换。
      let changed = false;
      for (const { entry } of entries) {
        if (record.orders.has(entry.id)) continue;
        order(record, entry.id);
        const d = record.depth;
        if (entry.day > d.day) { d.day = entry.day; changed = true; }
        const e = entry.event;
        if (e.type === 'phase.changed' && e.phase === 'night' && !d.night) { d.night = true; changed = true; }
        if (e.type === 'nomination.made') { d.nominations++; changed = true; }
        if (e.type === 'vote.settled') { d.votes++; changed = true; }
        if (e.type === 'execution.resolved') { d.executions++; changed = true; }
      }
      // 普通读档只重建顺序。撤销还需保留原始事件和后续送达，待新存档落盘再替换旧分支。
      if (!record.rewind && simulator?.restoring?.()) {
        return;
      }
      if (!simulator?.live) {
        const last = entries.findLast(row => row.deliveries)?.entry;
        if (last) void progress(gameId, roundLabel(last.day, last.phase));
      }
      const batch: GameArchiveEventInput[] = entries.map(({ entry, publicEntry, deliveries }) => ({
        id: entry.id, order: order(record, entry.id), payload: payload(entry),
        ...(!record.guestArchive && publicEntry && { publicPayload: payload(publicEntry) }),
        ...(!record.guestArchive && deliveries && { deliveries: deliveries.filter(d => record.accounts.has(d.accountId)).map(d => ({ accountId: d.accountId, payload: payload(d.entry) })) }),
      }));
      if (record.rewind) record.rewind.push(...batch);
      else {
        const depth = changed ? { ...record.depth } : undefined;
        void enqueue(gameId, async () => {
          await repository.upsertEvents(gameId, batch);
          if (depth) await repository.update(gameId, { depth });
        });
      }
    },
    players(gameId, players) {
      const record = active.get(gameId);
      if (!record) return;
      // 离席后停止向旧账号写入该座位的身份。
      for (const seat of record.seatOwners.keys()) {
        if (record.players.has(seat) && !players.some(player => player.seat === seat)) record.seatOwners.delete(seat);
      }
      const changes: PlayerSnapshot[] = [];
      for (const { seat, role, alignment, alive } of players) {
        const previous = record.players.get(seat);
        if (previous?.role === role && previous.alignment === alignment && previous.alive === alive) continue;
        const actorId = record.seatOwners.get(seat);
        if (!actorId) continue;
        const snapshot = { actorId, role, alignment, alive };
        changes.push(snapshot);
        record.players.set(seat, snapshot);
      }
      const regular = players.filter(p => p.seat <= record.seats);
      if (regular.length === record.seats) {
        record.depth.alive = regular.filter(p => p.alive).length;
        record.depth.reachedThree ||= record.depth.alive === 3;
      }
      if (changes.length && !record.rewind && !simulator?.restoring?.()) {
        const depth = { ...record.depth };
        void enqueue(gameId, () => repository.update(gameId, { participants: changes, depth }));
      }
    },
  };
  async function flush(gameId?: GameId) {
    if (gameId) { while (tails.has(gameId)) await Promise.allSettled([tails.get(gameId)!]); }
    else { while (tails.size) await Promise.allSettled(tails.values()); }
    const failures: unknown[] = [];
    for (const [save, id] of [...terminalRepairs]) {
      if (gameId && gameId !== id) continue;
      try { await retry(save); } catch (error) { failures.push(error); }
    }
    for (const id of [...missing]) {
      if (gameId && gameId !== id) continue;
      try {
        await retry(() => repository.update(id, { incomplete: true }));
        missing.delete(id);
      } catch (error) { failures.push(error); }
    }
    if (failures.length) throw new AggregateError(failures, 'game archive flush failed');
  }
  function interrupt(gameId: GameId, reason: GameInterruptionReason | 'preserve' | undefined = disposalReason) {
    const record = active.get(gameId);
    if (!record) return;
    active.delete(gameId);
    if (reason !== 'preserve' && !record.finished && !record.rewind && !simulator?.restoring?.()) {
      const endedAt = recordingNow();
      void terminal(gameId, { status: 'interrupted', endedAt, interruptionReason: reason });
    }
  }
  return {
    observer, flush, interrupt, progress,
    voice(gameId: GameId, voiceMembers: number) {
      if (!active.has(gameId)) return;
      return enqueue(gameId, () => repository.update(gameId, { voiceMembers }));
    },
    action(gameId: GameId) {
      const record = active.get(gameId);
      if (!record || record.rewind || simulator?.restoring?.()) return;
      const action = { at: recordingNow(), key: randomUUID() };
      return enqueue(gameId, () => repository.update(gameId, { action }));
    },
    beginRewind() { rewindNextStart = !!simulator?.live; },
    async commitRewind(id: string) {
      const gameId = id as GameId;
      const record = active.get(gameId);
      if (!record?.rewind || record.finished) return;
      const events = record.rewind;
      const players = [...record.players.values()];
      record.rewind = undefined;
      const depth = { ...record.depth };
      await enqueue(gameId, async () => {
        await repository.rewindLiveGame(gameId, events, players);
        await repository.update(gameId, { depth });
      });
    },
    /** 每个模拟器独占记录器。先标记释放原因，避免回收回调抢先把可恢复的进度记为中断。 */
    setDisposalReason(reason: GameInterruptionReason | 'preserve') { disposalReason = reason; },
    dealt(gameId: GameId, deal: GameDeal) {
      const record = active.get(gameId);
      if (!record || record.rewind) return Promise.resolve();
      const dealtAt = recordingNow();
      const snapshot = { ...deal, depth: { ...record.depth }, activity: { bins: {}, lastAt: null } };
      return enqueue(gameId, () => repository.update(gameId, { deal: snapshot, dealtAt }));
    },
    markIncomplete(gameId: GameId) {
      return enqueue(gameId, async () => { missing.add(gameId); });
    },
    async start(room: RoomView, gameId: GameId, starter: NonNullable<GameArchiveStart['starter']>) {
      const participants = actors(room, simulator);
      const players = participants.filter(actor => actor.kind === 'player');
      const ai = players.filter(actor => actor.actorType === 'ai').length;
      const accounts = new Set(participants.flatMap(actor => actor.accountId === null ? [] : [actor.accountId]));
      const guestArchive = !!simulator?.guest || room.members.some(member => member.guest);
      const rewind = rewindNextStart ? [] : undefined;
      rewindNextStart = false;
      const seatOwners = new Map(players.map(actor => [actor.seat!, actor.actorId]));
      active.set(gameId, { guestArchive, seatOwners, accounts, orders: new Map(), players: new Map(), finished: false, rewind,
        seats: room.seatCount, depth: { day: 0, night: false, nominations: 0, votes: 0, executions: 0, alive: null, reachedThree: false } });
      if (rewind || simulator?.restoring?.()) return;
      await track(gameId, register({ gameId, roomId: simulator?.live ? null : room.id, title: room.title, startedAt: recordingNow(),
        ...(guestArchive && { guestArchive: true }),
        starter: { accountId: starter.accountId, displayName: simulator?.displayName ?? starter.displayName },
        source: simulator?.live ? 'live-storytelling' : simulator ? 'simulation' : 'room',
        roster: !ai ? 'human' : ai === players.length ? 'ai' : 'mixed',
        storytellerType: room.storyteller.kind, participants }));
    },
    chat(event: RoomChatEvent) {
      if (!event.gameId || event.channel !== 'public' || !event.publication) return;
      const gameId = event.gameId, record = active.get(gameId);
      if (!record) return;
      const { seq, at, sender, body } = event.entry;
      const chat = { kind: 'chat', entry: { seq, at, sender, body } } as const;
      const id = event.publication.id;
      const input = { id, order: order(record, id), payload: chat, ...(!record.guestArchive && { publicPayload: chat }) };
      if (record.rewind) record.rewind.push(input);
      else if (!simulator?.restoring?.()) void enqueue(gameId, () => repository.upsertEvents(gameId, [input]));
    },
    async finish(result: FinishedGame) {
      const record = active.get(result.gameId);
      if (record) record.finished = true;
      if (record?.rewind || simulator?.restoring?.()) return;
      const { gameId, winner, revealed } = result;
      const participants = result.players.map(({ accountId, role, alignment, alive, won }) => ({ actorId: accountId, role, alignment, alive, won }));
      await terminal(gameId, { status: 'finished', endedAt: recordingNow(), winner, revealed, participants });
    },
    async dispose() {
      for (const gameId of active.keys()) interrupt(gameId, disposalReason ?? 'server-restart');
      await flush();
    },
  };
}
