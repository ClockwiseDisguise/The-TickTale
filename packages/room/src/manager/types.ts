import type {
  AccountId, CharacterRegistry, DecisionGateway, DecisionId, GameId, GameProjectionOptions, GameView,
  PendingDecision, RandomSource, RoomId, StorytellerContextSnapshot, Team,
} from '@ticktale/core';
import type { AiSpeechConfig } from '../ai-speech.js';
import type { ChatEntry, ChatPage } from '../chat-log.js';
import type { RoomCommandQueue } from '../command-queue.js';
import type { DeliveryDelay } from '../delivery-clock.js';
import type { RoomGameCommand, RoomCommandResult } from '../game-command.js';
import type { FinishedGame } from '../game-outcome.js';
import type {
  GameJournalPage, GameSession, GameSessionSnapshot, PublishedChat, RoomArchiveObserver, SeatHistoryEvent,
} from '../game-session.js';
import type { GrimoireOperation } from '../grimoire-access.js';
import type { InvitationKind } from '../invitations.js';
import type { JoinThrottle, RoomKeyHasher, RoomRepository } from '../ports.js';
import type {
  RoomActor, RoomConfigurationView, RoomScript, RoomSetupView, RoomStartConfiguration, RoomSummary, RoomView,
  SpectatorVisibility,
} from '../room.js';
import type { AutomatedDecision, StorytellerMode } from '../storyteller-control.js';
import type { TimeKey } from '../timing.js';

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

export interface SeatActionGuard extends ChatOperation {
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
  readonly simulation?: boolean;
  /** 仅由单设备宿主标记正在重放的存档，客户端不能指定。 */
  readonly restoring?: () => boolean;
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
  readonly archive?: RoomArchiveObserver;
  readonly beforeGameStarted?: (room: RoomView, gameId: GameId, starter: RoomActor) => Promise<void>;
  readonly flushArchive?: (gameId: GameId) => Promise<void>;
  readonly onGameStarted?: (room: RoomView, gameId: GameId, scriptRoleIds: readonly string[], aiSpeech: AiSpeechConfig) => void;
  /** 仅在引擎成功完成发牌后通知，失败回滚不产生开局统计。 */
  readonly onGameDealt?: (room: RoomView, gameId: GameId, starter: RoomActor, scriptName: string, instanceId?: number) => void;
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
  tableAction(roomId: RoomId, actorId: AccountId, action: import('@ticktale/core').TableAction): Promise<RoomView>;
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
  /** 房主中止指定的进行中对局并解散房间，不判胜负、不触发终局战绩。 */
  abort(roomId: RoomId, actorId: AccountId, gameId: GameId): Promise<RoomView>;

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
