import type { AutomatedDecision } from './storyteller-control.js';
import type {
  AccountId, CharacterRegistry, CommandActor, DecisionGateway, DecisionId,
  GameId, GameProjectionOptions, GameView, GameViewer, PendingDecision, RandomSource,
  RoomId, StorytellerContextSnapshot, Team,
} from '@ticktale/core';
import { createRoomCommandQueue } from './command-queue.js';
import type { RoomCommandQueue } from './command-queue.js';
import { roomAdminSummary } from './administration.js';
import type { RoomAdministration } from './administration.js';
import { RoomError } from './errors.js';
import { createRoomInvitations, unavailableInvitation, type InvitationKind } from './invitations.js';
import { assertTime, DEFAULT_TIMES, type TimeKey } from './timing.js';
import { toRoomCommandError, toRoomDecisionError } from './game-errors.js';
import { isStorytellerCommand } from './game-command.js';
import type { RoomGameCommand, RoomCommandResult } from './game-command.js';
import type { FinishedGame, FinishedGamePlayer } from './game-outcome.js';
import { createGameSession } from './game-session.js';
import { assertDeliveryDelay, DEFAULT_DELIVERY_DELAY, type DeliveryDelay } from './delivery-clock.js';
import { assertAiSpeechConfig, copyAiSpeechConfig, DEFAULT_AI_SPEECH_CONFIG, sameAiSpeechConfig, type AiSpeechConfig } from './ai-speech.js';
import type { GameJournalPage, GameSession, GameSessionSnapshot, PublishedChat, SeatHistoryEvent } from './game-session.js';
import { createChatLog, type ChatChannel, type ChatEntry, type ChatLog, type ChatPage } from './chat-log.js';
import {
  actorSnapshot, assertGeneratedGameId, assertGeneratedRoomCode, assertIdentifier, assertRoomCode, isRoomKey, leaveSeat,
  normalizeRoomKey, normalizeTitle, readRoomTime, isHumanStoryteller, requirePreparationController, requireHost, requireMember, requireRemovable, requireStoryteller,
  takeSeat, vacantAiSeats, addAiMembers, isReturningHuman, requireHumanMember, uniqueMemberName, expireGuests, requireAiAccess,
} from './lobby.js';
import type { JoinThrottle, RoomKeyHasher, RoomRepository } from './ports.js';
import {
  normalizeScript, randomRolePresets, roomConfigurationView,
  roomSetupView, sameScript, startSeats,
} from './preparation.js';
import { cloneRoom, roomSeatIds, roomSummary, roomView } from './room.js';
import { aiSeatProfiles } from './ai-profiles.js';
import type {
  Room, RoomActor, RoomConfigurationView, RoomScript, RoomSetupView, RoomStartConfiguration, RoomSummary, RoomView,
  SpectatorVisibility,
} from './room.js';
import { assertRoomAction, transitionRoom } from './room-state.js';
import type { RoomTransition } from './room-state.js';

import type { StorytellerMode } from './storyteller-control.js';
import type { GrimoireOperation } from './grimoire-access.js';

const ROOM_ID_ATTEMPTS = 8;
/** 当前进程内共享，避免两个 manager 使用同一仓库时分配重复的房间实例号。 */
let nextRoomInstance = 0;
/** finished 房间从终局起保留的时长；到期由宿主调用 reclaimFinishedRooms 回收记录与会话。 */
const DEFAULT_FINISHED_ROOM_TTL_MS = 30 * 60_000;
const FINISHED_SWEEP_RETRY_MS = 60_000;

/** 准备期座位数的合法区间：未选剧本时沿用 5–15，选了剧本取剧本范围并封顶 20。 */
function seatRange(room: Room): { readonly min: number; readonly max: number } {
  return {
    min: room.script ? room.script.minPlayers : 5,
    max: room.script ? Math.min(room.script.maxPlayers, 20) : 15,
  };
}

function resizeSeats(room: Room, seatCount: number) {
  const occupied = room.members.flatMap(member =>
    !member.ai && member.seat !== null && member.seat > seatCount ? [member.seat] : []).sort((a, b) => a - b);
  if (occupied.length) {
    throw new RoomError('invalid-player-count', `seats ${occupied.join(', ')} are occupied; move those players before reducing seats`);
  }
  room.members = room.members.filter(member => !(member.ai && member.seat !== null && member.seat > seatCount));
  const previousIds = roomSeatIds(room);
  room.seatIds = Array.from({ length: seatCount }, (_, i) => previousIds[i] ?? `seat-${room.version + 1}-${i + 1}`);
  room.seatCount = seatCount;
}

/** 房主重复提交同一说书人选择时保持幂等；换人/换模式则继续提交变更。 */
function sameStoryteller(room: Room, kind: 'human' | 'ai', actorId: AccountId): boolean {
  if (room.storyteller.kind === 'ai') return kind === 'ai';
  return kind === 'human' && room.storyteller.accountId === actorId;
}

export interface CreateRoomInput {
  readonly title: string;
  readonly roomKey?: string;
  readonly seatCount?: number;
  readonly memberLimit?: number;
}

export interface RoomAccessPatch {
  readonly allowGuests?: boolean;
  readonly linksEnabled?: boolean;
  readonly resetBypass?: boolean;
}

export interface ListRoomsInput {
  readonly offset?: number;
  readonly limit?: number;
}

export interface RoomOperation<T> {
  readonly accepted: Promise<{ readonly gameId: GameId }>;
  readonly completed: Promise<T>;
}

export interface StartGameResult {
  readonly room: RoomView;
  /** 可写会话句柄留在房间层；宿主只需要局号去关联事件与投影。 */
  readonly gameId: GameId;
}

/** 固定公聊、首日邪恶方群组，以及只表达"我与某人"的一对一线程。 */
export type ChatChannelInput =
  | { readonly kind: 'public' }
  | { readonly kind: 'evil' }
  | { readonly kind: 'direct'; readonly peerAccountId: AccountId };

export interface ChatOperation {
  readonly gameId: string;
  readonly seat: number;
  readonly operationId: string;
}

interface SeatActionGuard extends ChatOperation {
  valid(snapshot: GameSessionSnapshot): boolean;
}

export interface ChatReceipt {
  readonly gameId: string;
  readonly playerId: string;
  readonly operationId: string;
  readonly accepted: true;
  readonly channel: 'public' | 'direct' | 'evil';
  readonly peerAccountId?: string;
  readonly entryId: string;
  readonly seq: number;
}

/** 房间层发布的聊天事件；recipients 由当前成员表计算，宿主只负责按账号投递。 */
export interface RoomChatEvent {
  readonly receipt?: ChatReceipt;
  readonly operationId?: string;
  /** 未开局时没有对局时钟或局内历史。 */
  readonly position?: GameSession['chatPosition'];
  readonly publication?: PublishedChat;
  readonly seatRecipients: readonly { readonly accountId: AccountId; readonly seat: number; readonly publishOrder?: number }[];
  readonly roomId: RoomId;
  /** 未开局时为 undefined；聊天记录本身按房间保存，跨开局连续。 */
  readonly gameId?: GameId;
  readonly channel: 'public' | 'direct' | 'evil';
  readonly recipients: readonly AccountId[];
  readonly entry: ChatEntry;
}

export interface RoomSeatHistory {
  readonly head: number;
  readonly snapshot: GameSessionSnapshot;
  readonly names: GameSession['seatNames'];
  readonly events: readonly SeatHistoryEvent[];
}

export interface RoomManagerDeps {
  readonly manualProgression?: boolean;
  /** Only supplied by the isolated, virtual-seat storyteller runtime. */
  readonly liveStorytelling?: { memberName(id: string): string | undefined };
  readonly repository: RoomRepository;
  readonly roomId: () => RoomId;
  /** 宿主提供不可预测、独立于房号的随机凭证。 */
  readonly inviteToken?: () => string;
  readonly now: () => number;
  /** 密钥摘要由宿主注入 Argon2id，房间域不自己决定散列参数。 */
  readonly keys: RoomKeyHasher;
  /** 账号 + 房间维度的失败计数；多节点部署需要共享实现。 */
  readonly joinThrottle: JoinThrottle;
  /** 宿主可以提供共享队列，后续对局命令继续使用同一条串行管道。 */
  readonly queue?: RoomCommandQueue;
  /** 开局校验与角色分发的角色目录；房间域不自己维护官方清单。 */
  readonly registry: CharacterRegistry;
  readonly roleMetadata?: (id: string) => { readonly name?: string; readonly team?: Team } | undefined;
  /** 角色洗牌与其它随机选择的端口；核心层与房间层都不读全局随机源。 */
  readonly random: RandomSource;
  /** 每局一个新的对局 id。 */
  readonly gameId: () => GameId;
  /** 每个新对局调用一次；宿主可在这里挂待决策持久化与通信路由。 */
  readonly createGateway?: () => DecisionGateway;
  /** finished 房间从终局起保留多久；默认 30 分钟，回收同时丢弃进程内会话。 */
  readonly finishedRoomTtlMs?: number;
  readonly onChange?: (roomId: RoomId) => void;
  /** 聊天写入后的推送回调；不参与房间快照通知。 */
  readonly onChat?: (event: RoomChatEvent) => void;
  /** Supplies a globally unique virtual identity without creating an account. */
  readonly aiMemberId?: () => AccountId;
  /** 内容包的人设清单；补位时逐席分配，房主也可在准备期改选。 */
  readonly personas?: readonly { readonly id: string; readonly nickname: string }[];
  /** AI 头像编号目录，与人设分别随机分配。 */
  readonly aiAvatarIds?: readonly number[];
  /** AI 日常昵称池；与人设分别分配，更换人设时保留昵称。 */
  readonly aiNicknames?: readonly string[];
  readonly archive?: import('./game-session.js').RoomArchiveObserver;
  readonly beforeGameStarted?: (room: RoomView, gameId: GameId, starter: RoomActor) => Promise<void>;
  readonly flushArchive?: (gameId: GameId) => Promise<void>;
  readonly onGameStarted?: (room: RoomView, gameId: GameId, scriptRoleIds: readonly string[], aiSpeech: AiSpeechConfig) => void;
  readonly onRoomEnded?: (roomId: RoomId, gameId: GameId) => void;
  readonly onRoomDisposed?: (roomId: RoomId, gameId: GameId) => void;
  readonly aiAvailable?: (ownerId: AccountId) => Promise<boolean>;
  readonly deliveryRandom?: () => number;
  readonly decideStoryteller?: (roomId: RoomId, ownerId: AccountId | undefined, snapshot: () => StorytellerContextSnapshot, gameId: GameId) => AutomatedDecision | undefined;
  /**
   * 终局战绩落库。房间状态已经提交为 finished 后才调用；重复结束同一局
   * 由宿主按 gameId 幂等处理。回调失败会作为本次操作失败上报。
   */
  readonly onGameFinished?: (result: FinishedGame) => void | Promise<void>;
}

export interface RoomManager {
  grimoireOperation(roomId: RoomId, actorId: AccountId, operation: GrimoireOperation, grantId: string, guard?: SeatActionGuard): Promise<void>;
  chooseStoryteller(roomId: RoomId, actorId: AccountId, kind: 'human' | 'ai'): Promise<RoomView>;
  retryStoryteller(roomId: RoomId, actorId: AccountId): Promise<void>;
  create(actor: RoomActor, input: CreateRoomInput): Promise<RoomView>;
  list(viewerId: AccountId, input?: ListRoomsInput): Promise<readonly RoomSummary[]>;
  /** 账号当前所在的未结束房间（大厅或进行中）；多间并存时取最近加入的一间。 */
  active(viewerId: AccountId): Promise<RoomView | null>;
  get(roomId: RoomId, actorId: AccountId): Promise<RoomView>;
  join(roomId: RoomId, actor: RoomActor, roomKey?: string, inviteToken?: string): Promise<RoomView>;
  access(roomId: RoomId, actorId: AccountId, patch: RoomAccessPatch): Promise<RoomView>;
  share(roomId: RoomId, actorId: AccountId, kind: InvitationKind): Promise<string>;
  preview(token: string): Promise<{ room: RoomView; bypass: boolean }>;
  /**
   * 受宿主邀请入房：跳过房间密钥，其余门禁（黑名单、容量、单房间约束、
   * 大厅状态）与 `join` 相同。只允许在已验证好友邀请后由宿主调用。
   */
  joinByInvitation(roomId: RoomId, actor: RoomActor): Promise<RoomView>;
  /** 无成员校验的投影，仅供宿主做邀请摘要等跨账号场景；不直接暴露给客户端。 */
  peek(roomId: RoomId): Promise<RoomView>;
  publicVoiceRoom(roomId: RoomId): Promise<{ room: RoomView; window: string } | undefined>;
  leave(roomId: RoomId, actorId: AccountId): Promise<RoomView>;
  sit(roomId: RoomId, actorId: AccountId, seat: number): Promise<RoomView>;
  stand(roomId: RoomId, actorId: AccountId): Promise<RoomView>;
  assignSeat(roomId: RoomId, actorId: AccountId, targetId: AccountId, seat: number): Promise<RoomView>;
  removeFromSeat(roomId: RoomId, actorId: AccountId, targetId: AccountId): Promise<RoomView>;
  transferHost(roomId: RoomId, actorId: AccountId, targetId: AccountId): Promise<RoomView>;
  transferStoryteller(roomId: RoomId, actorId: AccountId, targetId: AccountId): Promise<RoomView>;
  /** 房主改名：准备期与对局中都允许；标题按房间域规则规范化。 */
  rename(roomId: RoomId, actorId: AccountId, title: string): Promise<RoomView>;
  /** 房主轮换房间密钥：仅 lobby；与旧钥相同时幂等返回，不升版本。 */
  setKey(roomId: RoomId, actorId: AccountId, roomKey: string | null): Promise<RoomView>;
  kick(roomId: RoomId, actorId: AccountId, targetId: AccountId): Promise<RoomView>;
  ban(roomId: RoomId, actorId: AccountId, targetId: AccountId): Promise<RoomView>;
  unban(roomId: RoomId, actorId: AccountId, targetId: AccountId): Promise<RoomView>;
  setVisibility(roomId: RoomId, actorId: AccountId, visibility: SpectatorVisibility): Promise<RoomView>;
  /**
   * 房主关闭房间：`lobby` 与 `finished` 可关，进行中的对局须先结束；
   * 唯一例外是对局无法继续的 `playing` 房间（本地会话缺失或网关已封），允许房主回收。
   */
  close(roomId: RoomId, actorId: AccountId): Promise<RoomView>;

  /** 所有成员可读的准备快照：剧本与进度聚合，不含角色预设与待办选择。 */
  getSetup(roomId: RoomId, actorId: AccountId): Promise<RoomSetupView>;
  /** 说书人专用配置快照：准备进度加逐座角色预设、选择器与待办选择。 */
  getConfiguration(roomId: RoomId, actorId: AccountId): Promise<RoomConfigurationView>;
  setTime(roomId: RoomId, actorId: AccountId, key: TimeKey, value: number): Promise<RoomView>;
  setDeliveryDelay(roomId: RoomId, actorId: AccountId, delay: DeliveryDelay): Promise<RoomView>;
  setAiSpeech(roomId: RoomId, actorId: AccountId, config: AiSpeechConfig): Promise<RoomView>;
  setScript(roomId: RoomId, actorId: AccountId, script: RoomScript): Promise<RoomView>;
  addSeat(roomId: RoomId, actorId: AccountId): Promise<RoomView>;
  addAiAtSeat(roomId: RoomId, actorId: AccountId, seat: number): Promise<RoomView>;
  /** 准备期为某个 AI 座位换人设；显示名同步改为新人设昵称。 */
  setAiPersona(roomId: RoomId, actorId: AccountId, targetId: AccountId, personaId: string): Promise<RoomView>;
  fillAiSeats(roomId: RoomId, actorId: AccountId): Promise<RoomView>;
  clearAiSeats(roomId: RoomId, actorId: AccountId): Promise<RoomView>;
  removeSeat(roomId: RoomId, actorId: AccountId, seat: number): Promise<RoomView>;
  /** 直接设定座位数；缩小座位不得裁掉已入座的玩家。 */
  setSeatCount(roomId: RoomId, actorId: AccountId, seatCount: number): Promise<RoomView>;

  /** accepted 在配置校验与 playing CAS 后兑现；completed 等首夜及终局持久化完成。 */
  startGame(roomId: RoomId, actorId: AccountId, configuration?: RoomStartConfiguration): RoomOperation<StartGameResult>;
  /** 房间层完成账号→座位映射后转发 core 命令；写操作仍走同一串行队列。 */
  dispatch(roomId: RoomId, actorId: AccountId, command: RoomGameCommand, guard?: SeatActionGuard): RoomOperation<RoomCommandResult>;
  getGameSnapshot(roomId: RoomId, actorId: AccountId): Promise<GameSessionSnapshot>;
  /**
   * 按查看者权限拉取一页对局日志。`afterOffset` 是送达顺序里的位置下标，
   * 不是 seq；`limit` 由宿主固定，客户端不能传。鉴权与成员校验同快照。
   */
  getGameJournal(roomId: RoomId, actorId: AccountId, afterOffset: number, epoch: string, limit: number): Promise<GameJournalPage>;
  /** Internal actor-authorized facts for a particular seat and game. */
  getSeatHistory(roomId: RoomId, actorId: AccountId, gameId: GameId, seat: number, knownHead?: number): Promise<RoomSeatHistory>;
  /** 向已授权的公聊、邪恶方群组或一对一私聊追加消息。 */
  chatSend(roomId: RoomId, actorId: AccountId, channel: ChatChannelInput, body: string, operation?: ChatOperation, canDeliver?: (snapshot: GameSessionSnapshot) => boolean): Promise<ChatReceipt | undefined>;
  readChatReceipt(roomId: RoomId, actorId: AccountId, channel: ChatChannelInput, operation: ChatOperation): Promise<ChatReceipt | undefined>;
  /** 按频道游标拉取聊天页；私聊只允许查看自己参与的线程。 */
  getChatHistory(roomId: RoomId, actorId: AccountId, channel: ChatChannelInput, afterOffset: number, limit: number): Promise<ChatPage>;
  setVote(roomId: RoomId, actorId: AccountId, voteId: string, raised: boolean, useDeadVote: boolean, votesOrGuard?: number | SeatActionGuard, guard?: SeatActionGuard): Promise<void>;
  advanceVote(roomId: RoomId, actorId: AccountId, voteId: string): Promise<void>;
  setStorytellerMode(roomId: RoomId, actorId: AccountId, mode: StorytellerMode): Promise<void>;
  setRoutineConfirmation(roomId: RoomId, actorId: AccountId, confirmRoutineActions: boolean): Promise<RoomView>;
  /** 对局时钟与自动决策；宿主按交互需要高频调用（当前 250ms）。 */
  tick(): void;
  /**
   * 回收到期终局房间。与 `tick` 解耦：宿主按远低于对局 tick 的频率调用
   * （当前 15 分钟），未到期或没有终局房间时只做一次时刻比较。时钟非法或
   * 仓库故障只跳过本轮并退避重试，不会以 rejection 结束。
   */
  reclaimFinishedRooms(): Promise<void>;
  reclaimExpiredGuests(isLive: (id: AccountId) => boolean): Promise<void>;
  drain(): Promise<void>;
  dispose(): void;
  /** 按查看者权限裁剪后的对局投影。 */
  getGameView(roomId: RoomId, actorId: AccountId, options?: GameProjectionOptions): Promise<GameView>;
  /** 说书人看全部待决策，玩家只看自己的，未入座成员看不到。 */
  pendingDecisions(roomId: RoomId, actorId: AccountId): Promise<readonly PendingDecision[]>;
  answerDecision(roomId: RoomId, actorId: AccountId, decisionId: DecisionId, answer: unknown, guard?: SeatActionGuard): Promise<void>;
  abandonDecision(roomId: RoomId, actorId: AccountId, decisionId: DecisionId): Promise<void>;
}

/**
 * 大厅与房间事务用例层。所有操作者身份来自已认证宿主；本包执行房间权限，
 * 不解析 Cookie。每次修改先复制快照，完整通过规则后才 CAS 提交；宿主仅在
 * 成功返回后广播投影。
 *
 * RoomManager 持有唯一写队列与会话，负责账号→座位映射、决策权限与生命周期持久化。
 * GameSession 只编排核心引擎、投票时钟和已交付信息，不另建写队列。
 */
export function createRoomManager(deps: RoomManagerDeps): RoomManager & { readonly administration: RoomAdministration } {
  const queue = deps.queue ?? createRoomCommandQueue();
  /** 单房间限制是账号级不变量，与房间写队列分开，避免与房间锁交叉等待。 */
  const accountQueue = createRoomCommandQueue();
  const invitations = createRoomInvitations(deps.inviteToken);
  const accountKey = (accountId: AccountId): RoomId => `account:${accountId}` as RoomId;
  const sessions = new Map<RoomId, GameSession>();
  const initialRoster = new WeakMap<GameSession, { members: Room['members']; starter: RoomActor }>();
  /** 聊天记录按房间保存：房间存在即可聊，不依赖对局会话。 */
  const chats = new Map<RoomId, ChatLog>();
  const deliveredOperations = new WeakMap<GameSession, Map<string, ChatReceipt>>();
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
  const operate = <T>(id: RoomId, action: (accept: (gameId: GameId) => void) => Promise<T>): RoomOperation<T> => {
    let accept!: (value: { gameId: GameId }) => void;
    let reject!: (cause: unknown) => void;
    const accepted = new Promise<{ gameId: GameId }>((resolve, fail) => { accept = resolve; reject = fail; });
    let completed: Promise<T>;
    if (disposed || writers.has(id) || (sessions.get(id)?.pending.length ?? 0) > 0) {
      completed = Promise.reject(new RoomError(disposed ? 'invalid-game' : (sessions.get(id)?.pending.length ?? 0) > 0 ? 'decision-pending' : 'game-busy', 'room writer is unavailable'));
    } else {
      // Reserve before any asynchronous repository reads: competing intents cannot
      // silently queue behind a suspended engine operation.
      writers.add(id);
      completed = queue.run(id, async () => {
        if (disposed) throw new RoomError('invalid-game', 'manager is disposed');
        return action(gameId => accept({ gameId }));
      }).finally(() => { writers.delete(id); notify(id); });
    }
    void accepted.catch(() => undefined);
    operations.add(completed);
    void completed.then(() => operations.delete(completed), error => { operations.delete(completed); reject(error); });
    return { accepted, completed };
  };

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
  /** 已结束（finished）的房间不占用玩家的单房间名额。 */
  const findActiveRoom = async (accountId: AccountId): Promise<Room | undefined> => {
    const rooms = await deps.repository.list();
    const entries = rooms.flatMap(room => {
      const member = room.members.find((candidate) => candidate.accountId === accountId);
      return member && (room.status === 'lobby' || room.status === 'playing')
        ? [{ room, joinedAt: member.joinedAt }] : [];
    });
    entries.sort((left, right) => right.joinedAt - left.joinedAt
      || right.room.createdAt - left.room.createdAt
      || (left.room.id < right.room.id ? 1 : left.room.id > right.room.id ? -1 : 0));
    return entries[0]?.room;
  };
  const assertNoOtherActiveRoom = async (accountId: AccountId, except?: RoomId): Promise<void> => {
    const active = await findActiveRoom(accountId);
    if (active && active.id !== except) {
      throw new RoomError('active-room', 'account already belongs to another active room');
    }
  };
  const loadLobby = async (id: RoomId): Promise<Room> => {
    const room = await find(id);
    assertRoomAction(room, 'lobby');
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
    mutate: (draft: Room, now: number) => boolean | 'discard' | Promise<boolean>,
    afterSave?: () => void,
  ): Promise<RoomView> => {
    // Reject against authoritative state before joining a writer that may be
    // suspended on a decision. A reserved startup may not have saved playing yet.
    const observed = await load(id);
    if (writers.has(id)) throw new RoomError('game-busy', 'room writer is unavailable');
    return queue.run(id, async () => {
      const current = await load(id);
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
    });
  };
  const change = (id: RoomId, mutate: (draft: Room, now: number) => boolean | 'discard' | Promise<boolean>): Promise<RoomView> =>
    changeIn(loadLobby, id, mutate);
  const fillVacancies = (id: RoomId, actorId: AccountId, seat?: number) => change(id, async (room, now) => {
    requirePreparationController(room, actorId);
    requireAiAccess(room, actorId);
    const newId = deps.aiMemberId;
    if (!newId) throw new RoomError('forbidden', 'AI player seats are unavailable');
    const seats = vacantAiSeats(room, seat);
    if (!seats.length) return false;
    if (!await deps.aiAvailable?.(room.hostId)) throw new RoomError('ai-model-unavailable', '房主尚未配置可用的玩家模型');
    addAiMembers(room, seats, now, newId, aiSeatProfiles(room.members, seats.length, deps.personas ?? [], deps.aiAvatarIds ?? [], deps.random, deps.aiNicknames));
    return true;
  });
  const loadSession = async (
    id: RoomId,
    actorId: AccountId,
  ): Promise<{ readonly room: Room; readonly member: ReturnType<typeof requireMember>; readonly session: GameSession }> => {
    const expected = sessions.get(id);
    const room = await find(id);
    assertRoomAction(room, 'read');
    const member = requireMember(room, actorId);
    const session = sessions.get(id);
    if (disposed || expected !== session) throw new RoomError('game-not-started', 'session changed during lookup');
    if (!session) throw new RoomError('game-not-started', 'no game session is attached to this room');
    session.syncMembers(room.members);
    return { room, member, session };
  };
  /** 聊天只要求房间可读且操作者是成员；对局会话可有可无。 */
  const loadChatContext = async (
    id: RoomId,
    actorId: AccountId,
  ): Promise<{ readonly room: Room; readonly member: ReturnType<typeof requireMember>; readonly chat: ChatLog }> => {
    const room = await find(id);
    assertRoomAction(room, 'read');
    const member = requireMember(room, actorId);
    let chat = chats.get(id);
    if (!chat) {
      chat = createChatLog({ now: deps.now });
      chats.set(id, chat);
    }
    // 所有访问都经过同一复核边界，避免并发重试越过首次建日志的请求。
    // 房间解散或管理器释放后不能留下孤儿日志或继续投递。
    const gone = !await deps.repository.find(id);
    if (disposed || gone) {
      if (chats.get(id) === chat) chats.delete(id);
      throw disposed
        ? new RoomError('invalid-game', 'manager is disposed')
        : new RoomError('room-not-found', 'room does not exist');
    }
    return { room, member, chat };
  };
  const releaseRoomState = (id: RoomId): void => {
    chats.delete(id);
    invitations.revoke(id);
  };
  /** 房间角色 → core 投影视角；快照、日志与视图都从这里取，避免各自漂移。 */
  const gameViewer = (
    room: Room,
    member: ReturnType<typeof requireMember>,
    actorId: AccountId,
  ): GameViewer => isHumanStoryteller(room, actorId)
    ? { kind: 'storyteller' as const }
    : member.seat === null ? { kind: 'spectator' as const } : { kind: 'player' as const, seat: member.seat };
  /**
   * 把宿主输入解析成会话频道。发送时必须核对对端仍是成员；历史只要求查看者
   * 是成员，对端已离开时仍可回看自己参与的线程。
   */
  const chatChannel = (
    room: Room,
    member: ReturnType<typeof requireMember>,
    input: ChatChannelInput,
    requirePeer: boolean,
  ): ChatChannel => {
    if (input.kind === 'public') return { kind: 'public' };
    if (input.kind === 'evil') {
      const group = sessions.get(room.id)?.evilChatMembers;
      if (!group || (!isHumanStoryteller(room, member.accountId) && !group.some(candidate => candidate.accountId === member.accountId))) {
        throw new RoomError('forbidden', 'evil group is not available to this member');
      }
      return { kind: 'evil' };
    }
    if (input.peerAccountId === member.accountId) {
      throw new RoomError('invalid-request', 'cannot message yourself');
    }
    const peer = room.members.find(candidate => candidate.accountId === input.peerAccountId);
    if (!peer && requirePeer) throw new RoomError('forbidden', 'chat peer is not in this room');
    return {
      kind: 'direct',
      peer: { accountId: input.peerAccountId, displayName: peer?.displayName ?? '' },
    };
  };
  function chatOperationRecord(id: RoomId, actorId: AccountId, channel: ChatChannelInput, operation: ChatOperation,
    { room, member, session }: Awaited<ReturnType<typeof loadSession>>) {
    if (disposed || sessions.get(id) !== session || session.gameId !== operation.gameId)
      throw new RoomError('game-not-started', 'chat operation game changed');
    if (member.seat === null || member.seat !== operation.seat || isHumanStoryteller(room, actorId))
      throw new RoomError('forbidden', 'chat operation seat changed');
    if (!operation.operationId) throw new RoomError('invalid-request', 'missing chat operation ID');
    const key = JSON.stringify([actorId, operation.seat, operation.operationId]);
    const previous = deliveredOperations.get(session)?.get(key);
    const peer = channel.kind === 'direct' ? channel.peerAccountId : undefined;
    if (previous && (previous.channel !== channel.kind || previous.peerAccountId !== peer))
      throw new RoomError('invalid-request', 'chat operation recipient changed');
    return { key, previous };
  }
  const findDecision = (session: GameSession, decisionId: DecisionId): PendingDecision | undefined =>
    session.pending.find((candidate) => candidate.id === decisionId);
  /**
   * 玩家只能操作自己的决策；说书人是例外：玩家掉线且暂时无法重连时，由说书人
   * 代为回答或放弃，事后告知本人。房间层没有在线状态，何时把代操作入口交给
   * 说书人、如何事后告知，都是通信层的职责。
   */
  const assertDecisionOwner = (
    room: Room,
    member: ReturnType<typeof requireMember>,
    decision: PendingDecision,
    actorId: AccountId,
  ): void => {
    const owned = isHumanStoryteller(room, actorId)
      || (member.seat !== null && decision.ownerSeat === member.seat);
    if (!owned) throw new RoomError('decision-not-owner', 'this decision belongs to another participant');
  };
  /** 关闭终局房间时丢弃进程内会话；网关已在对局结束时封闭，close 是幂等收尾。 */
  const reclaimSession = (id: RoomId): void => {
    const session = sessions.get(id);
    if (!session) return;
    sessions.delete(id);
    try { session.close(); }
    finally { disposeRoom(id, session.gameId); }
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
    const latest = await find(id);
    const verdict = session.state.verdict;
    if (deps.onGameFinished && !verdict) throw new RoomError('invalid-game', 'ended game has no verdict');
    const draft = cloneRoom(latest);
    transitionRoom(draft, 'finish');
    const endedAt = Math.max(readRoomTime(deps.now), latest.updatedAt);
    stamp(draft, latest, endedAt);
    if (!await deps.repository.save(draft, latest.version)) throw new RoomError('version-conflict', 'room changed; reload before retrying');
    nextReclaimAt = Math.min(nextReclaimAt, endedAt + finishedRoomTtlMs);
    notify(id);
    // 先停掉在途模型请求，再交给宿主落战绩；清理失败不能让已提交的终局回滚。
    runHook(() => deps.onRoomEnded?.(id, session.gameId));
    if (deps.onGameFinished && verdict) {
      const players = session.state.players.flatMap<FinishedGamePlayer>(player => {
        const member = initialRoster.get(session)?.members.find(candidate => candidate.seat === player.seat);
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
  const rollbackStart = async (id: RoomId, playing: Room): Promise<void> => {
    try {
      const stored = await deps.repository.find(id);
      if (!stored || stored.version !== playing.version || stored.status !== 'playing') return;
      const draft = cloneRoom(stored);
      transitionRoom(draft, 'rollback');
      stamp(draft, stored, Math.max(readRoomTime(deps.now), stored.updatedAt));
      if (await deps.repository.save(draft, stored.version)) notify(id);
    } catch {
      // 回滚失败不能覆盖首夜失败本身；房间留在 playing 时会话缺失可被宿主发现。
    }
  };
  const gameActor = (room: Room, actorId: AccountId, type: RoomGameCommand['type']): CommandActor => {
    const member = requireMember(room, actorId);
    if (isStorytellerCommand(type)) {
      const simulationHost = deps.manualProgression && room.hostId === actorId &&
        ['enterNight', 'enterDay', 'nominations', 'startVote', 'endNominations', 'execute'].includes(type);
      if (!isHumanStoryteller(room, actorId) && !simulationHost) {
        throw new RoomError('forbidden', 'only the storyteller may perform this action');
      }
      return { kind: 'storyteller' };
    }
    if (type !== 'nominate' && type !== 'publicClaim' && type !== 'privateVisit') {
      throw new RoomError('invalid-game-command', `unknown game command: ${String(type)}`);
    }
    if (isHumanStoryteller(room, actorId) || member.seat === null) {
      throw new RoomError('forbidden', 'only a seated player may perform this action');
    }
    return { kind: 'player', seat: member.seat };
  };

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
      const rooms = (await deps.repository.list())
        .filter((room) => input.status === undefined || room.status === input.status)
        .filter(room => {
          if (input.kind === 'guest' && !room.members.some(member => member.guest)) return false;
          if (input.kind === 'account' && room.members.some(member => member.guest)) return false;
          if (input.kind === 'ai' && room.storyteller.kind !== 'ai' && !room.members.some(member => member.ai)) return false;
          return !needle || [room.id, room.title, room.script?.name, ...room.members.map(member => member.displayName)]
            .some(value => value?.toLowerCase().includes(needle));
        })
        .sort((left, right) => right.updatedAt - left.updatedAt || right.createdAt - left.createdAt
          || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
      return {
        rooms: rooms.slice(offset, offset + limit)
          .map(room => {
            const session = sessions.get(room.id);
            return roomAdminSummary(room, room.status === 'playing' && isGameRunning(room.id), session?.gameId,
              session && initialRoster.get(session)?.starter.displayName);
          }),
        total: rooms.length,
      };
    },
    async forceClose(id) {
      let latest = await find(id);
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
      }
      throw new RoomError('version-conflict', 'room changed; reload before retrying');
    },
  };

  function guardAction(id: RoomId, room: Room, session: GameSession, actorId: AccountId, guard?: SeatActionGuard) {
    if (!guard) return;
    if (disposed || session !== sessions.get(id) || session.gameId !== guard.gameId)
      throw new RoomError('game-not-started', 'seat operation belongs to another game');
    const member = requireMember(room, actorId);
    if (!guard.operationId || member.seat !== guard.seat || member.seat === null || isHumanStoryteller(room, actorId))
      throw new RoomError('forbidden', 'seat operation binding is invalid');
    if (!guard.valid(session.snapshot({ kind: 'player', seat: member.seat }, actorId)))
      throw new RoomError('command-not-allowed', 'seat operation window closed');
  }

  const dispatchOwned = (id: RoomId, actorId: AccountId, command: RoomGameCommand, guard?: SeatActionGuard): RoomOperation<RoomCommandResult> => {
      return operate(id, async accept => {
        const room = await find(id);
        assertRoomAction(room, 'game');
        const session = sessions.get(id);
        if (!session) throw new RoomError('game-not-started', 'no game session is attached to this room');
        const actor = gameActor(room, actorId, command.type);
        session.syncMembers(room.members);
        let result: RoomCommandResult;
        try {
          guardAction(id, room, session, actorId, guard);
          session.validate(command, actor);
          accept(session.gameId);
          result = await session.dispatch(command, actor, actorId);
        } catch (cause) { throw toRoomCommandError(cause, command.type); }
        if (session.state.status === 'ended') {
          try { await finishRoom(id, session); }
          catch (cause) { session.recordError(actorId); throw cause; }
        }
        return result;
      });
  };

  /** 只有实际提交的密钥才占用尝试次数。昂贵的验证留在房间写队列外。 */
  const verifyKey = async (id: RoomId, accountId: AccountId, key: string, hash: string) => {
    const now = readRoomTime(deps.now);
    const reserved = await deps.joinThrottle.reserve(id, accountId, now);
    if (reserved > 0) throw new RoomError('join-cooldown', 'too many room key attempts', reserved);
    let matches: boolean;
    try {
      matches = isRoomKey(key) && await deps.keys.verify(key, hash);
    } catch (error) {
      await deps.joinThrottle.reset(id, accountId);
      throw error;
    }
    if (!matches) {
      const locked = await deps.joinThrottle.recordFailure(id, accountId, now);
      if (locked > 0) throw new RoomError('join-cooldown', 'too many wrong room keys', locked);
      throw new RoomError('wrong-room-key', 'invalid room key');
    }
    await deps.joinThrottle.reset(id, accountId);
  };

  const findInvitedRoom = async (id: RoomId, token: string) => {
    if (invitations.resolve(token).id !== id) throw unavailableInvitation();
    const room = await deps.repository.find(id);
    if (!room || room.status === 'closed') throw unavailableInvitation();
    return { room, bypass: invitations.resolve(token, room).bypass };
  };

  /** 手动、分享链接和已验证的站内邀请都要通过同一条成员写入路径。 */
  const joinRoom = async (id: RoomId, actor: RoomActor, credential: 'friend' | { roomKey?: string; inviteToken?: string }) => {
    const member = actorSnapshot(actor);
    const token = credential === 'friend' ? undefined : credential.inviteToken;
    const load = async () => token === undefined ? find(id) : (await findInvitedRoom(id, token)).room;
    const current = await load();
    const reload = async () => {
      const room = await load();
      if (room.instanceId !== current.instanceId) throw new RoomError('room-not-found', 'room has been replaced');
      return room;
    };
    const isMember = (room: Room) => isReturningHuman(room, member.accountId);
    const reconnect = async (): Promise<RoomView | null> => {
      const room = await reload();
      if (room.bannedAccountIds.includes(member.accountId)) throw new RoomError('banned', 'account is banned from this room');
      return isMember(room) ? roomView(room) : null;
    };
    if (isMember(current)) {
      // 进行中的引擎写入可能暂停等待玩家，此时重连只读，不能排在引擎之后。
      const reconnected = writers.has(id) || current.status !== 'lobby'
        ? await reconnect() : await queue.run(id, reconnect);
      if (reconnected) return reconnected;
    }
    return accountQueue.run(accountKey(member.accountId), async () => {
      const lobby = await reload();
      if (isMember(lobby)) {
        if (lobby.bannedAccountIds.includes(member.accountId)) throw new RoomError('banned', 'account is banned from this room');
        return roomView(lobby);
      }
      await assertNoOtherActiveRoom(member.accountId, id);
      assertRoomAction(lobby, 'lobby');
      const bypass = credential === 'friend' || (token !== undefined && invitations.resolve(token, lobby).bypass);
      if (!bypass && lobby.keyHash !== undefined) {
        if (!credential.roomKey) throw new RoomError(token ? 'room-key-required' : 'wrong-room-key', 'room key required');
        await verifyKey(id, member.accountId, credential.roomKey, lobby.keyHash);
      }
      // 在写队列中重新解析凭证、检查当前密钥与成员限制，避免校验期间撤销或换房。
      return changeIn(async () => {
        const room = await reload();
        assertRoomAction(room, 'lobby');
        return room;
      }, id, (room, joinedAt) => {
        if (!bypass && room.keyHash !== undefined && (room.keyVersion !== lobby.keyVersion || room.keyHash !== lobby.keyHash)) {
          throw new RoomError(token && !credential.roomKey ? 'room-key-required' : 'wrong-room-key', 'room key changed');
        }
        if (room.bannedAccountIds.includes(member.accountId)) throw new RoomError('banned', 'account is banned from this room');
        if (isMember(room)) return false;
        if (member.guest && room.allowGuests === false) throw new RoomError('guest-not-allowed', 'new guests are disabled');
        if (room.members.length >= room.memberLimit) throw new RoomError('room-full', 'room is full');
        room.members.push({ ...member, seat: null, joinedAt });
        return true;
      });
    });
  };

  const manager: RoomManager = {
    async create(actor, input) {
      const owner = actorSnapshot(actor);
      const title = normalizeTitle(input.title);
      const roomKey = input.roomKey === undefined ? undefined : normalizeRoomKey(input.roomKey);
      const seatCount = input.seatCount ?? 5;
      const memberLimit = input.memberLimit ?? 32;
      if (!Number.isInteger(seatCount) || seatCount < 1 || seatCount > 20
        || !Number.isInteger(memberLimit) || memberLimit < 2 || memberLimit > 64) {
        throw new RoomError('invalid-room', 'invalid seat or member capacity');
      }
      const keyHash = roomKey === undefined ? undefined : await deps.keys.hash(roomKey);
      return accountQueue.run(accountKey(owner.accountId), async () => {
        await assertNoOtherActiveRoom(owner.accountId);
        for (let attempt = 0; attempt < ROOM_ID_ATTEMPTS; attempt += 1) {
          const id = deps.roomId();
          assertGeneratedRoomCode(id);
          const now = readRoomTime(deps.now);
          const room: Room = {
            id, instanceId: ++nextRoomInstance, title, status: 'lobby', hostId: owner.accountId,
            storyteller: { kind: 'human', accountId: owner.accountId },
            seatCount, seatIds: Array.from({ length: seatCount }, (_, i) => `seat-${i + 1}`), memberLimit, spectatorVisibility: 'public',
            ...(keyHash !== undefined ? { keyHash } : {}), allowGuests: true, linksEnabled: true,
            script: null, rolePresets: [], deliveryDelay: { ...DEFAULT_DELIVERY_DELAY },
            aiSpeech: copyAiSpeechConfig(),
            members: [{ ...owner, seat: null, joinedAt: now }], bannedAccountIds: [],
            version: 0, createdAt: now, updatedAt: now,
          };
          const inserted = await queue.run(id, async () => {
            if (!await deps.repository.insert(room)) return false;
            invitations.revoke(id);
            return true;
          });
          if (inserted) return roomView(room);
        }
        throw new RoomError('room-id-conflict', 'could not allocate a unique room code');
      });
    },
    async list(viewerId, input = {}) {
      assertIdentifier(viewerId);
      const offset = input.offset ?? 0;
      const limit = input.limit ?? 20;
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new RoomError('invalid-room', 'invalid room list range');
      }
      const rooms = await deps.repository.list();
      return rooms.filter((room) => room.status === 'lobby' && room.keyHash !== undefined && !room.bannedAccountIds.includes(viewerId))
        .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        .slice(offset, offset + limit).map(roomSummary);
    },
    async active(viewerId) {
      assertIdentifier(viewerId);
      const room = await findActiveRoom(viewerId);
      return room ? roomView(room) : null;
    },
    async get(id, actorId) {
      const room = await find(id);
      assertRoomAction(room, 'read');
      requireMember(room, actorId);
      return roomView(room);
    },
    async publicVoiceRoom(id) {
      const room = await find(id);
      const session = sessions.get(id);
      const day = session?.publicVoiceDay;
      const window = room.status === 'playing'
        ? day === undefined ? undefined : session!.gameId + '/' + day
        : room.status === 'closed' ? undefined : room.status;
      if (window === undefined) return undefined;
      return { room: roomView(room), window: room.createdAt + '/' + window };
    },
    async peek(id) {
      return roomView(await find(id));
    },
    joinByInvitation: (id, actor) => joinRoom(id, actor, 'friend'),
    join: (id, actor, roomKey, inviteToken) => joinRoom(id, actor, { roomKey, inviteToken }),
    access(id, actorId, { allowGuests, linksEnabled, resetBypass }) {
      return changeIn(loadLobby, id, room => {
        requireHost(room, actorId);
        const guests = allowGuests ?? room.allowGuests ?? true;
        const links = linksEnabled ?? room.linksEnabled ?? true;
        if (!resetBypass && guests === (room.allowGuests ?? true) && links === (room.linksEnabled ?? true)) return false;
        room.allowGuests = guests;
        room.linksEnabled = links;
        return true;
      }, resetBypass ? () => invitations.revoke(id, true) : undefined);
    },
    async share(id, actorId, kind) {
      await loadLobby(id);
      if (writers.has(id)) throw new RoomError('game-busy', 'room writer is unavailable');
      return queue.run(id, async () => {
        const room = await loadLobby(id);
        requireHost(room, actorId);
        return invitations.share(room, kind);
      });
    },
    async preview(token) {
      const { room, bypass } = await findInvitedRoom(invitations.resolve(token).id, token);
      return { room: roomView(room), bypass };
    },
    leave: (id, actorId) => change(id, (room) => {
      requireHumanMember(room, actorId);
      if (room.members.every(member => member.accountId === actorId || member.ai)) {
        transitionRoom(room, 'close');
        room.members = [];
        return 'discard';
      }
      if (room.hostId === actorId) throw new RoomError('must-transfer-host', 'transfer host authority before leaving');
      if (isHumanStoryteller(room, actorId)) throw new RoomError('must-transfer-storyteller', 'transfer storyteller authority before leaving');
      room.members = room.members.filter((member) => member.accountId !== actorId);
      return true;
    }),
    sit: (id, actorId, seat) => change(id, (room) => takeSeat(room, actorId, seat)),
    stand: (id, actorId) => change(id, (room) => leaveSeat(room, actorId)),
    assignSeat: (id, actorId, targetId, seat) => change(id, (room) => {
      requireStoryteller(room, actorId);
      const member = requireHumanMember(room, targetId);
      if (deps.liveStorytelling && member.seat !== seat) {
        const displaced = room.members.find(candidate => candidate.seat === seat);
        if (displaced) displaced.seat = member.seat;
      }
      return takeSeat(room, targetId, seat);
    }),
    removeFromSeat: (id, actorId, targetId) => change(id, (room) => {
      requireStoryteller(room, actorId);
      requireHumanMember(room, targetId);
      return leaveSeat(room, targetId);
    }),
    transferHost: (id, actorId, targetId) => changeIn(async roomId => {
      const room = await find(roomId);
      assertRoomAction(room, 'read');
      return room;
    }, id, (room) => {
      requireHost(room, actorId);
      requireHumanMember(room, targetId);
      if (room.hostId === targetId) return false;
      room.hostId = targetId;
      return true;
    }),
    rename: (id, actorId, title) => changeIn(async roomId => {
      const room = await find(roomId);
      assertRoomAction(room, 'read');
      return room;
    }, id, (room) => {
      requireHost(room, actorId);
      const next = normalizeTitle(title);
      if (room.title === next) return false;
      room.title = next;
      return true;
    }),
    setKey: (id, actorId, roomKey) => change(id, async (room) => {
      requireHost(room, actorId);
      if (roomKey === null) {
        if (room.keyHash === undefined) return false;
        delete room.keyHash;
        return true;
      }
      const next = normalizeRoomKey(roomKey);
      // Argon2 摘要带随机盐，不能用 hash 相等判断；同钥时保持幂等、不推版本。
      if (room.keyHash !== undefined && await deps.keys.verify(next, room.keyHash)) return false;
      room.keyHash = await deps.keys.hash(next);
      return true;
    }),
    async chooseStoryteller(id, actorId, kind) {
      if (kind !== 'human' && kind !== 'ai') throw new RoomError('invalid-configuration', 'invalid storyteller kind');
      const current = await loadLobby(id);
      requireHost(current, actorId);
      if (kind === 'ai') requireAiAccess(current, actorId);
      if (sameStoryteller(current, kind, actorId)) return roomView(current);
      if (kind === 'ai' && !await deps.aiAvailable?.(actorId)) throw new RoomError('ai-model-unavailable', '请先在账号设置中配置可用模型');
      return change(id, room => {
        requireHost(room, actorId);
        if (kind === 'ai') requireAiAccess(room, actorId);
        if (sameStoryteller(room, kind, actorId)) return false;
        if (kind === 'ai') {
          room.storyteller = { kind: 'ai' };
          // AI 主持使用选择 AI 时的账号模型配置，不随后续房主转让变化。
          room.aiOwnerId = actorId;
        } else {
          room.storyteller = { kind: 'human', accountId: actorId };
          delete room.aiOwnerId;
          // 接任人类说书人时让出玩家座位。
          requireMember(room, actorId).seat = null;
        }
        return true;
      });
    },
    async retryStoryteller(id, actorId) {
      const { room, session } = await loadSession(id, actorId);
      requireHost(room, actorId);
      requireAiAccess(room, actorId);
      if (room.storyteller.kind !== 'ai') throw new RoomError('forbidden', 'AI hosting required');
      session.retryStoryteller();
    },
    transferStoryteller: (id, actorId, targetId) => change(id, (room) => {
      requireMember(room, actorId);
      // 房主可以在准备期随时收回或转交；现任人类说书人仍可把身份让给别人。
      if (room.hostId !== actorId) requireStoryteller(room, actorId);
      const target = requireHumanMember(room, targetId);
      if (isHumanStoryteller(room, targetId)) return false;
      // 玩家可以直接被设为说书人，原座位让出给其他玩家。
      target.seat = null;
      room.storyteller = { kind: 'human', accountId: targetId };
      delete room.aiOwnerId;
      return true;
    }),
    kick: (id, actorId, targetId) => change(id, (room) => {
      // AI 座位等价于“移除这个 AI 座位”：真人主持房里说书人也要能单独移除。
      if (room.members.some(member => member.accountId === targetId && member.ai)) requirePreparationController(room, actorId);
      else requireHost(room, actorId);
      requireRemovable(room, targetId);
      room.members = room.members.filter((member) => member.accountId !== targetId);
      return true;
    }),
    ban: (id, actorId, targetId) => change(id, (room) => {
      requireHost(room, actorId);
      assertIdentifier(targetId);
      requireRemovable(room, targetId);
      if (room.members.some(member => member.accountId === targetId && member.ai)) throw new RoomError('forbidden', 'cannot ban a virtual player');
      if (room.bannedAccountIds.includes(targetId)) return false;
      room.bannedAccountIds.push(targetId);
      room.members = room.members.filter((member) => member.accountId !== targetId);
      return true;
    }),
    unban: (id, actorId, targetId) => change(id, (room) => {
      requireHost(room, actorId);
      assertIdentifier(targetId);
      if (!room.bannedAccountIds.includes(targetId)) return false;
      room.bannedAccountIds = room.bannedAccountIds.filter((accountId) => accountId !== targetId);
      return true;
    }),
    setVisibility: (id, actorId, visibility) => change(id, (room) => {
      requireStoryteller(room, actorId);
      if (visibility !== 'public' && visibility !== 'storyteller') throw new RoomError('invalid-room', 'invalid spectator visibility');
      if (room.spectatorVisibility === visibility) return false;
      room.spectatorVisibility = visibility;
      return true;
    }),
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

    async getSetup(id, actorId) {
      const room = await find(id);
      assertRoomAction(room, 'read');
      requireMember(room, actorId);
      return roomSetupView({ ...room, times: sessions.get(id)?.times ?? room.times }, deps.registry);
    },
    async getConfiguration(id, actorId) {
      const room = await find(id);
      assertRoomAction(room, 'read');
      requireStoryteller(room, actorId);
      return roomConfigurationView({ ...room, times: sessions.get(id)?.times ?? room.times }, deps.registry);
    },
    setDeliveryDelay: (id, actorId, delay) => change(id, room => {
      requirePreparationController(room, actorId);
      assertDeliveryDelay(delay);
      if (room.deliveryDelay.minSeconds === delay.minSeconds && room.deliveryDelay.maxSeconds === delay.maxSeconds) return false;
      room.deliveryDelay = { ...delay };
      return true;
    }),
    setAiSpeech: (id, actorId, config) => change(id, room => {
      requireHost(room, actorId);
      requireAiAccess(room, actorId);
      assertAiSpeechConfig(config);
      if (sameAiSpeechConfig(room.aiSpeech ?? DEFAULT_AI_SPEECH_CONFIG, config)) return false;
      room.aiSpeech = copyAiSpeechConfig(config);
      return true;
    }),
    async setTime(id, actorId, key, value) {
      assertTime(key, value);
      const room = await find(id);
      requirePreparationController(room, actorId);
      if (room.status === 'lobby') return change(id, draft => {
        requirePreparationController(draft, actorId);
        draft.times = { ...DEFAULT_TIMES, ...draft.times, [key]: value };
        return true;
      });
      const { session, room: current } = await loadSession(id, actorId);
      requireStoryteller(current, actorId);
      session.setTime(key, value);
      return roomView(current);
    },
    setScript: (id, actorId, script) => change(id, (room) => {
      requirePreparationController(room, actorId);
      const next = normalizeScript(script, deps.registry);
      if (sameScript(room.script, next)) return false;
      if (room.seatCount > next.maxPlayers) resizeSeats(room, next.maxPlayers);
      room.script = next;
      room.rolePresets = [];
      return true;
    }),
    fillAiSeats: (id, actorId) => fillVacancies(id, actorId),
    addAiAtSeat: (id, actorId, seat) => fillVacancies(id, actorId, seat),
    setAiPersona: (id, actorId, targetId, personaId) => change(id, room => {
      requirePreparationController(room, actorId);
      requireAiAccess(room, actorId);
      const persona = deps.personas?.find(candidate => candidate.id === personaId);
      if (!persona) throw new RoomError('invalid-configuration', 'unknown AI persona');
      const index = room.members.findIndex(member => member.accountId === targetId);
      if (index < 0 || room.members[index]!.ai !== true) {
        throw new RoomError('invalid-configuration', 'target is not an AI player');
      }
      if (room.members[index]!.personaId === personaId) return false;
      const others = room.members.filter((_, candidate) => candidate !== index);
      room.members[index] = {
        ...room.members[index]!,
        personaId,
        displayName: deps.aiNicknames?.length ? room.members[index]!.displayName : uniqueMemberName(others, persona.nickname),
      };
      return true;
    }),
    clearAiSeats: (id, actorId) => change(id, room => {
      requirePreparationController(room, actorId);
      // 隔离运行时没有 AI 生成器，但读取到的 AI 座位仍需可清理。
      if (!room.members.some(member => member.ai)) return false;
      room.members = room.members.filter(member => !member.ai);
      return true;
    }),
    addSeat: (id, actorId) => change(id, (room) => {
      requirePreparationController(room, actorId);
      const { max } = seatRange(room);
      if (room.seatCount >= max) {
        throw new RoomError('invalid-player-count', `seat count cannot exceed ${max}`);
      }
      room.seatIds = [...roomSeatIds(room), `seat-${room.version + 1}-${room.seatCount + 1}`];
      room.seatCount += 1;
      return true;
    }),
    removeSeat: (id, actorId, seat) => change(id, (room) => {
      requirePreparationController(room, actorId);
      if (!Number.isInteger(seat) || seat < 1 || seat > room.seatCount) {
        throw new RoomError('invalid-seat', 'seat is outside this room');
      }
      const { min } = seatRange(room);
      if (room.seatCount <= min) {
        throw new RoomError('invalid-player-count', `seat count cannot go below ${min}`);
      }
      room.seatIds = roomSeatIds(room).filter((_, i) => i !== seat - 1);
      room.seatCount -= 1;
      // AI 必须占座：删除座位时移除该 AI 成员，不能退回旁观。
      room.members = room.members.filter(member => !(member.ai && member.seat === seat));
      for (const member of room.members) {
        if (member.seat === null) continue;
        if (member.seat === seat) member.seat = null;
        else if (member.seat > seat) member.seat -= 1;
      }
      return true;
    }),
    setSeatCount: (id, actorId, seatCount) => change(id, (room) => {
      requirePreparationController(room, actorId);
      const { min, max } = seatRange(room);
      if (!Number.isInteger(seatCount) || seatCount < min || seatCount > max) {
        throw new RoomError('invalid-player-count', `seat count must be between ${min} and ${max}`);
      }
      if (seatCount === room.seatCount) return false;
      if (deps.liveStorytelling) {
        for (const member of room.members) if (member.seat !== null && member.seat > seatCount) member.seat = null;
      }
      resizeSeats(room, seatCount);
      return true;
    }),

    startGame(id, actorId, configuration) {
      return operate(id, async accept => {
        const current = await loadLobby(id);
        requirePreparationController(current, actorId);
        if (current.storyteller.kind === 'ai' || current.members.some(member => member.ai)) requireAiAccess(current, actorId);
        if (current.storyteller.kind === 'human' && !configuration) throw new RoomError('invalid-game-setup', 'human hosting requires a complete configuration');
        if (current.storyteller.kind === 'ai' && configuration) throw new RoomError('forbidden', 'AI room configuration is server-generated');
        if (sessions.has(id)) throw new RoomError('game-already-started', 'a game session already exists for this room');
        const prepared = cloneRoom(current);
        const starter = requireMember(prepared, actorId);
        if (configuration) {
          if (configuration.seatCount !== current.seatCount) throw new RoomError('invalid-game-setup', '座位人数已变化，请重新核对配置');
          prepared.script = normalizeScript(configuration.script, deps.registry);
          for (const key of Object.keys(DEFAULT_TIMES) as TimeKey[]) assertTime(key, configuration.times[key]);
          prepared.times = { ...configuration.times };
          const presets = configuration.rolePresets;
          if (presets.length !== current.seatCount || new Set(presets.map(preset => preset.seat)).size !== current.seatCount
            || presets.some(preset => !Number.isSafeInteger(preset.seat) || preset.seat < 1 || preset.seat > current.seatCount)) {
            throw new RoomError('invalid-role-assignment', '请为当前每个座位各配置一个角色');
          }
          prepared.rolePresets = presets.map(preset => ({ ...preset, ...(preset.choices ? { choices: { ...preset.choices } } : {}) }));
        }
        if (current.storyteller.kind === 'ai') {
          if (prepared.script) prepared.script = normalizeScript(prepared.script, deps.registry);
          prepared.rolePresets = randomRolePresets(prepared, deps.registry, deps.random);
        }
        const { script, seats, setupChoices, outsiderChoices } = startSeats(prepared, deps.registry);
        if (current.storyteller.kind === 'ai' && (!current.aiOwnerId || !await deps.aiAvailable?.(current.aiOwnerId))) {
          throw new RoomError('ai-model-unavailable', '说书人尚未配置可用模型');
        }
        // 开局瞬间的房主是本局付费者：补位后房主被换成没有模型的账号时在这里拒绝。
        if (prepared.members.some(member => member.ai)
          && !(current.storyteller.kind === 'ai' && current.aiOwnerId === current.hostId)
          && !await deps.aiAvailable?.(current.hostId)) {
          throw new RoomError('ai-model-unavailable', '房主尚未配置可用的玩家模型');
        }
        const gameId = deps.gameId();
        assertGeneratedGameId(gameId);

        const session = createGameSession({
          members: prepared.members, archive: deps.archive,
          storytellerAccountId: current.storyteller.kind === 'human' ? current.storyteller.accountId : undefined,
          times: { ...DEFAULT_TIMES, ...prepared.times },
          roomId: id,
          gameId,
          registry: deps.registry, roleMetadata: deps.roleMetadata,
          random: deps.random,
          gateway: deps.createGateway?.(),
          now: deps.now,
          onChange: () => notify(id),
          automatedHost: current.storyteller.kind === 'ai',
          manualProgression: deps.manualProgression,
          liveStorytelling: !!deps.liveStorytelling,
          deliveryDelay: { ...prepared.deliveryDelay }, deliveryRandom: deps.deliveryRandom,
          confirmRoutineActions: prepared.confirmRoutineActions ?? true,
          script: { id: script.id, name: script.name, minPlayers: script.minPlayers, maxPlayers: script.maxPlayers },
          // Decisions need the current working state; client snapshots retain the committed baseline.
          decideStoryteller: deps.decideStoryteller?.(id, current.aiOwnerId, () => session.getStorytellerContext(), gameId),
        });

        const playing = cloneRoom(prepared);
        transitionRoom(playing, 'start');
        stamp(playing, current, Math.max(readRoomTime(deps.now), current.updatedAt));
        try {
          if (!await deps.repository.save(playing, current.version)) throw new RoomError('version-conflict', 'room changed; reload before starting');
        } catch (cause) {
          try { session.close(); } catch { /* Cleanup must not replace the CAS failure. */ }
          throw cause;
        }
        if (disposed) {
          try { session.close(); } catch { /* Cleanup must not skip rollback of the admitted CAS. */ }
          await rollbackStart(id, playing);
          throw new RoomError('invalid-game', 'manager is disposed');
        }

        sessions.set(id, session);
        initialRoster.set(session, { members: prepared.members, starter });
        try {
          if (deps.beforeGameStarted) await deps.beforeGameStarted(roomView(playing), gameId, starter);
          if (disposed || sessions.get(id) !== session) throw new RoomError('invalid-game', 'session closed during registration');
          // Attach player controllers before the engine can suspend on a first-night choice.
          deps.onGameStarted?.(roomView(playing), gameId, Object.freeze([...script.roles]), copyAiSpeechConfig(playing.aiSpeech));
          accept(gameId);
          notify(id);
          await session.start({
            gameId,
            script: { roles: [...script.roles], minPlayers: script.minPlayers, maxPlayers: script.maxPlayers },
            seats,
            setupChoices,
            outsiderChoices,
            options: { spectatorVisibility: current.spectatorVisibility },
          }, actorId);
        } catch (cause) {
          if (sessions.get(id) === session) {
            try { reclaimSession(id); } catch { /* Preserve the engine failure and still roll back. */ }
          }
          await rollbackStart(id, playing);
          throw cause;
        }
        if (session.state.status === 'ended') {
          try { return { room: await finishRoom(id, session), gameId }; }
          catch (cause) { session.recordError(actorId); throw cause; }
        }
        return { room: roomView(playing), gameId };
      });
    },
    dispatch(id, actorId, command, guard) {
      if (command.type !== 'publicClaim' && command.type !== 'reviewDeclaration' && command.type !== 'groupChoiceClock' && command.type !== 'privateVisit' && command.type !== 'judgeMadness') return dispatchOwned(id, actorId, command, guard);
      // Authentication and mailbox admission do not acquire a second engine writer.
      // The active ballot operation owns execution, persistence and terminal cleanup.
      let accept!: (value: { gameId: GameId }) => void;
      let reject!: (error: unknown) => void;
      const accepted = new Promise<{ gameId: GameId }>((resolve, fail) => { accept = resolve; reject = fail; });
      const completed = (async () => {
        const room = await find(id);
        const actor = gameActor(room, actorId, command.type);
        const session = sessions.get(id);
        if (!session || disposed) throw new RoomError('invalid-game', 'session unavailable');
        guardAction(id, room, session, actorId, guard);
        if (command.type === 'reviewDeclaration' || command.type === 'groupChoiceClock') {
          assertRoomAction(room, 'game');
          // Review settles a suspended declaration without acquiring its engine writer.
          session.validate(command, actor);
          const result = session.dispatch(command, actor, actorId);
          accept({ gameId: session.gameId });
          return result;
        }
        const replay = session.declarationReplay(command, actor);
        if (replay) { accept({ gameId: session.gameId }); return replay; }
        assertRoomAction(room, 'game');
        if (command.type === 'publicClaim' && session.supportsDeclarationInterrupt(command.claim)) {
          const result = session.interruptDeclaration(command, actor);
          accept({ gameId: session.gameId });
          return result;
        }
        if (command.type === 'judgeMadness' && session.supportsMadnessInterrupt()) {
          const result = session.interruptMadness(command, actor);
          accept({ gameId: session.gameId });
          return result;
        }
        const owned = dispatchOwned(id, actorId, command, guard);
        accept(await owned.accepted);
        return owned.completed;
      })();
      void accepted.catch(() => undefined);
      void completed.catch(reject);
      return { accepted, completed };
    },
    async grimoireOperation(id, actorId, operation, grantId, guard) {
      const { room, member, session } = await loadSession(id, actorId);
      guardAction(id, room, session, actorId, guard);
      session.grimoireOperation(operation, grantId, gameViewer(room, member, actorId), actorId);
    },
    async getGameSnapshot(id, actorId) {
      const { room, member, session } = await loadSession(id, actorId);
      const snapshot = session.snapshot(gameViewer(room, member, actorId), actorId);
      return { ...snapshot, busy: writers.has(id) || snapshot.busy };
    },
    async getGameJournal(id, actorId, afterOffset, epoch, limit) {
      const { room, member, session } = await loadSession(id, actorId);
      return session.journalPage(gameViewer(room, member, actorId), { afterOffset, epoch, limit });
    },
    async getSeatHistory(id, actorId, gameId, seat, knownHead) {
      const { room, member, session } = await loadSession(id, actorId);
      if (disposed || sessions.get(id) !== session || session.gameId !== gameId) {
        throw new RoomError('game-not-started', 'game changed during seat history lookup');
      }
      const viewer = gameViewer(room, member, actorId);
      if (viewer.kind !== 'player' || viewer.seat !== seat) throw new RoomError('forbidden', 'seat history requires its current player');
      const snapshot = session.snapshot(viewer, actorId);
      const names = new Map(session.seatNames.map(({ seat, name }) => [seat, name]));
      for (const member of room.members) if (member.seat !== null) names.set(member.seat, member.displayName);
      const head = session.seatHistoryHead(seat, actorId);
      return { snapshot: { ...snapshot, busy: writers.has(id) || snapshot.busy }, head,
        names: [...names].map(([seat, name]) => ({ seat, name })), events: knownHead === head ? [] : session.seatHistory(seat, actorId) };
    },
    async readChatReceipt(id, actorId, channel, operation) {
      const current = await loadSession(id, actorId);
      return chatOperationRecord(id, actorId, channel, operation, current).previous;
    },
    async chatSend(id, actorId, channel, body, operation, canDeliver) {
      const expected = sessions.get(id);
      const { room, member, chat } = await loadChatContext(id, actorId);
      const session = sessions.get(id);
      if (disposed || expected !== session) throw new RoomError('game-not-started', 'session changed during chat lookup');
      if (session && !session.initialized) throw new RoomError('game-busy', '正在开局，请稍后发送');
      if (session) session.syncMembers(room.members);
      if (operation && !session) throw new RoomError('game-not-started', 'no game session is attached to this room');
      const record = operation && session && chatOperationRecord(id, actorId, channel, operation, { room, member, session });
      if (record?.previous) return record.previous;
      const resolved = chatChannel(room, member, channel, true);
      if (canDeliver) {
        if (!session) throw new RoomError('game-not-started', 'no game session is attached to this room');
        if (!canDeliver(session.snapshot(gameViewer(room, member, actorId), actorId)))
          throw new RoomError('game-busy', '发言窗口已改变');
      }
      const position = session?.chatPosition;
      const entry = chat.send(
        { accountId: member.accountId, displayName: member.displayName },
        resolved,
        body,
        session && position ? { id: session.gameId, day: position.day, phase: position.phase } : undefined,
      );
      const recipients = resolved.kind === 'public'
        ? room.members.map(candidate => candidate.accountId)
        : resolved.kind === 'evil'
          ? room.members.filter(candidate => isHumanStoryteller(room, candidate.accountId)
            || session?.evilChatMembers?.some(member => member.accountId === candidate.accountId)).map(candidate => candidate.accountId)
          : [member.accountId, resolved.peer.accountId];
      const publication = session?.recordChat(entry, recipients);
      const receipt = operation && session && publication && Object.freeze({
        gameId: session.gameId, playerId: actorId, operationId: operation.operationId, accepted: true as const,
        channel: resolved.kind, ...(resolved.kind === 'direct' ? { peerAccountId: resolved.peer.accountId } : {}),
        entryId: publication.id, seq: entry.seq,
      });
      if (record && receipt && session) {
        const committed = deliveredOperations.get(session) ?? new Map<string, ChatReceipt>();
        committed.set(record.key, receipt);
        deliveredOperations.set(session, committed);
      }
      const seatRecipients = room.members.flatMap(candidate => candidate.seat !== null && recipients.includes(candidate.accountId)
        && !isHumanStoryteller(room, candidate.accountId) ? [{ accountId: candidate.accountId, seat: candidate.seat,
          ...(session && publication ? {publishOrder: session.seatHistoryHead(candidate.seat, candidate.accountId)} : {}) }] : []);
      try {
        const pushed = deps.onChat?.({ roomId: id, ...(session && publication ? { gameId: session.gameId, position: session.chatPosition, publication } : {}),
          channel: resolved.kind, recipients, entry, seatRecipients, ...(receipt ? { operationId: receipt.operationId, receipt } : {}) });
        void Promise.resolve(pushed).catch(() => {});
      } catch { /* 推送失败不能回滚已写入的内存消息 */ }
      return receipt;
    },
    async getChatHistory(id, actorId, channel, afterOffset, limit) {
      const { room, member, chat } = await loadChatContext(id, actorId);
      const resolved = chatChannel(room, member, channel, false);
      return chat.history(member.accountId, resolved, { afterOffset, limit });
    },
    async setVote(id, actorId, voteId, raised, useDeadVote, votesOrGuard, guard) {
      const { room, member, session } = await loadSession(id, actorId);
      if (member.seat === null || isHumanStoryteller(room, actorId)) throw new RoomError('forbidden', 'only seated players can vote');
      guardAction(id, room, session, actorId, typeof votesOrGuard === 'object' ? votesOrGuard : guard);
      session.setVote(member.seat, voteId, raised, useDeadVote, typeof votesOrGuard === 'number' ? votesOrGuard : undefined);
    },
    async advanceVote(id, actorId, voteId) {
      const { room, session } = await loadSession(id, actorId);
      if (!deps.manualProgression || room.hostId !== actorId) requireStoryteller(room, actorId);
      session.advanceVote(voteId);
    },
    async setStorytellerMode(id, actorId, mode) {
      const { room, session } = await loadSession(id, actorId);
      requireStoryteller(room, actorId);
      if (mode === 'automated') requireAiAccess(room, actorId);
      session.setStorytellerMode(mode);
    },
    async setRoutineConfirmation(id, actorId, confirmRoutineActions) {
      if (typeof confirmRoutineActions !== 'boolean') throw new RoomError('invalid-configuration', '常规行动确认设置无效');
      const room = await find(id);
      if (room.status === 'lobby') return change(id, draft => {
        requirePreparationController(draft, actorId);
        draft.confirmRoutineActions = confirmRoutineActions;
        return true;
      });
      const { room: current, session } = await loadSession(id, actorId);
      requireStoryteller(current, actorId);
      session.setRoutineConfirmation(confirmRoutineActions);
      return roomView(current);
    },
    tick() {
      if (disposed) return;
      for (const [id, session] of sessions) {
        const command = session.tick();
        const review = session.automaticMadness();
        if (review && session.supportsMadnessInterrupt()) {
          void session.interruptMadness(review, { kind: 'storyteller' }).catch(() => session.pauseAutomation());
          continue;
        }
        if ((command || review) && !writers.has(id)) {
          // The storyteller identity is reloaded, then admission and authorization
          // are rechecked through the same public writer as an HTTP command.
          void find(id).then(async room => {
            if (disposed || sessions.get(id) !== session || writers.has(id)) return;
            if (room.storyteller.kind === 'ai') {
              const operation = operate(id, async accept => {
                const latest = await find(id);
                if (latest.storyteller.kind !== 'ai' || sessions.get(id) !== session) throw new RoomError('invalid-game', 'session changed before automatic command');
                const action = review ? session.automaticMadness() : command && { type: command };
                if (!action) { accept(session.gameId); return; } // Already superseded or expired.
                session.validate(action, { kind: 'storyteller' });
                accept(session.gameId);
                await session.dispatch(action, { kind: 'storyteller' });
                if (session.state.status === 'ended') await finishRoom(id, session);
              });
              await operation.completed;
              return;
            }
            if (command && room.storyteller.kind === 'human') await manager.dispatch(id, room.storyteller.accountId, { type: command }).completed;
          }).catch(() => { session.pauseAutomation(); });
        }
      }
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
        // 已开局且失去唯一说书人或所有真人时，写队列可能正在等他们决策。用版本删除避免误关已经变化的房间。
        if (room.status === 'playing' && (room.members.every(m => m.ai || expired.has(m.accountId))
          || (room.storyteller.kind === 'human' && expired.has(room.storyteller.accountId)))) {
          if (await deps.repository.delete(room.id, room.version)) {
            const gameId = sessions.get(room.id)?.gameId;
            reclaimSession(room.id);
            releaseRoomState(room.id);
            notify(room.id);
            if (gameId) await deps.flushArchive?.(gameId);
          }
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
    async getGameView(id, actorId, options = {}) {
      const { room, member, session } = await loadSession(id, actorId);
      return session.project(gameViewer(room, member, actorId), options);
    },
    async pendingDecisions(id, actorId) {
      const { room, member, session } = await loadSession(id, actorId);
      if (isHumanStoryteller(room, actorId)) return session.pending;
      if (member.seat === null) return [];
      return session.pending.filter((decision) => decision.ownerSeat === member.seat);
    },
    async answerDecision(id, actorId, decisionId, answer, guard) {
      const { room, member, session } = await loadSession(id, actorId);
      const decision = session.decisionForAnswer(decisionId);
      if (!decision) {
        if (session.closed) throw new RoomError('decision-closed', 'the decision gateway is closed');
        throw new RoomError('decision-not-found', `no pending decision ${String(decisionId)}`);
      }
      guardAction(id, room, session, actorId, guard);
      assertDecisionOwner(room, member, decision, actorId);
      try {
        session.answer(decisionId, answer, isHumanStoryteller(room, actorId));
      } catch (cause) {
        throw toRoomDecisionError(cause);
      }
    },
    async abandonDecision(id, actorId, decisionId) {
      const { room, member, session } = await loadSession(id, actorId);
      const decision = findDecision(session, decisionId);
      // 放弃是幂等清理：已了结或不存在都当成功，重复清理不报错。
      if (!decision) return;
      assertDecisionOwner(room, member, decision, actorId);
      session.abandon(decisionId, isHumanStoryteller(room, actorId));
    },
  };
  return Object.assign(manager, { administration });
}
