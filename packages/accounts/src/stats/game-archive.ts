import type { AccountId, Alignment, GameId, JournalEntry, RoleId, RoomId } from '@ticktale/core';

export type GameArchiveSource = 'room' | 'simulation' | 'live-storytelling' | 'result';
export type GameArchiveStatus = 'running' | 'finished' | 'interrupted';
/** 只记录导致本局停止的已知原因。早期档案不从游客的最后一次会话反推。 */
export type GameInterruptionReason = 'guest-exit' | 'guest-expired' | 'restart' | 'save-switch' | 'save-delete' | 'server-restart' | 'error';
export type GameArchiveRoster = 'human' | 'mixed' | 'ai';
export type GameArchiveStoryteller = 'human' | 'ai' | 'unknown';
export type GameArchiveViewer = { readonly kind: 'admin' } | {
  readonly kind: 'participant';
  readonly accountId: AccountId;
};

export interface GameArchiveActor {
  readonly actorId: string;
  readonly kind: 'player' | 'storyteller' | 'controller';
  readonly actorType: 'human' | 'ai' | 'simulated';
  readonly accountId: AccountId | null;
  readonly seat: number | null;
  readonly displayName: string | null;
}

export interface GameArchiveParticipant extends GameArchiveActor {
  readonly role: RoleId | null;
  readonly alignment: Alignment | null;
  readonly won: boolean | null;
  readonly alive: boolean | null;
}

export interface GameArchiveStart {
  readonly gameId: GameId;
  /** 含游客的对局仅供管理复盘，使用游客保留期限。 */
  readonly guestArchive?: boolean;
  /** 发起开局的账号可以没有入座，不授予参与者权限。 */
  readonly starter?: { readonly accountId: AccountId; readonly displayName: string };
  readonly roomId: RoomId | null;
  readonly title: string | null;
  readonly source: GameArchiveSource;
  readonly startedAt: number | null;
  readonly roster: GameArchiveRoster;
  readonly storytellerType: GameArchiveStoryteller;
  readonly participants: readonly GameArchiveActor[];
}

export interface GameArchiveParticipantUpdate {
  readonly actorId: string;
  readonly role?: RoleId;
  readonly alignment?: Alignment;
  readonly won?: boolean;
  readonly alive?: boolean;
}

export interface GameDepth {
  day: number;
  night: boolean;
  nominations: number;
  votes: number;
  executions: number;
  alive: number | null;
  reachedThree: boolean;
}

/** 键为发牌后经过的五分钟段序号。未采集和已采集但无操作要分开。 */
export interface GameActivity {
  bins: Record<string, number>;
  lastAt: number | null;
  lastWrite?: string;
}

/** 正式发牌后记录。游客信息仅用于后台按编号检索和汇总。 */
export interface GameDeal {
  readonly voiceMembers?: number;
  readonly depth?: GameDepth;
  readonly activity?: GameActivity;
  readonly scriptName: string;
  readonly seatCount: number;
  readonly guest?: { identity: 'guest' | 'mixed'; codes: string[] };
}

export interface GameArchiveUpdate {
  readonly voiceMembers?: number;
  readonly depth?: GameDepth;
  readonly action?: { at: number; key: string };
  /** A confirmed human arrival. The seat may have been released by an earlier participant. */
  readonly admission?: { accountId: AccountId; seat: number; displayName: string; guest?: boolean; guestCode?: string };
  readonly deal?: GameDeal;
  readonly dealtAt?: number;
  readonly progress?: string;
  readonly status?: Exclude<GameArchiveStatus, 'running'>;
  readonly interruptionReason?: GameInterruptionReason;
  readonly endedAt?: number;
  readonly winner?: Alignment;
  readonly revealed?: boolean;
  readonly incomplete?: boolean;
  /** 只有显式 status: 'finished' 才确认传入的终局字段。终局后忽略迟到的过程快照。 */
  readonly participants?: readonly GameArchiveParticipantUpdate[];
}

export interface GameArchiveSummary extends Omit<GameArchiveStart, 'participants' | 'starter' | 'guestArchive'> {
  readonly deal?: GameDeal | null;
  readonly progress?: string | null;
  readonly starterDisplayName?: string | null;
  readonly starterUsername?: string | null;
  readonly status: GameArchiveStatus;
  readonly interruptionReason?: GameInterruptionReason | null;
  readonly endedAt: number | null;
  readonly winner: Alignment | null;
  readonly revealed: boolean;
  readonly incomplete: boolean;
}

export interface GameArchiveDetail extends GameArchiveSummary {
  readonly participants: readonly GameArchiveParticipant[];
}

export interface GameArchiveChat {
  readonly seq: number;
  readonly at: number;
  readonly sender: { readonly accountId: AccountId; readonly displayName: string };
  readonly body: string;
}

export type GameArchiveEventPayload =
  | { readonly kind: 'journal'; readonly entry: JournalEntry }
  | { readonly kind: 'chat'; readonly entry: GameArchiveChat };

export interface GameArchiveEvent {
  readonly id: string;
  readonly order: number;
  readonly payload: GameArchiveEventPayload;
}

export interface GameArchiveEventInput extends GameArchiveEvent {
  /** 已公开的实际投影。缺省表示本次写入没有新增公开送达。 */
  readonly publicPayload?: GameArchiveEventPayload;
  /** 已实际送达该账号的投影，允许后续补充其他账号。 */
  readonly deliveries?: readonly {
    readonly accountId: AccountId;
    readonly payload: GameArchiveEventPayload;
  }[];
}

export type GameArchiveEventScope = 'visible' | 'full';

export interface GameArchiveEventCursor {
  readonly scope: GameArchiveEventScope;
  readonly order: number;
}

export interface GameArchiveCursor {
  readonly at: number;
  readonly gameId: GameId;
}

export interface GameArchiveListQuery {
  readonly limit: number;
  readonly identity?: 'all' | 'account' | 'with-guests' | 'guest' | 'mixed';
  readonly from?: number;
  readonly until?: number;
  readonly roomId?: string;
  readonly query?: string;
  readonly after?: GameArchiveCursor;
  readonly source?: GameArchiveSource;
  readonly roster?: GameArchiveRoster;
  readonly storytellerType?: GameArchiveStoryteller;
  readonly status?: GameArchiveStatus;
  readonly interruptionReason?: GameInterruptionReason | 'unknown';
}

export interface GameArchiveEventQuery {
  readonly limit: number;
  readonly after?: GameArchiveEventCursor;
}

export interface RecordsPage<T, Cursor> {
  readonly items: readonly T[];
  readonly nextCursor: Cursor | null;
}

export interface GameArchiveEventsPage extends RecordsPage<GameArchiveEvent, GameArchiveEventCursor> {
  readonly scope: GameArchiveEventScope;
}

/** 管理统计在服务端分批去重，身份和角色的关联不出现在汇总响应里。 */
export type AnalysisActor = Pick<GameArchiveParticipant, 'accountId' | 'kind' | 'role' | 'actorType'> & { gameId: GameId };

export interface GameArchiveRepository {
  analysisActors(ids: readonly GameId[]): Promise<AnalysisActor[]>;
  start(game: GameArchiveStart): Promise<void>;
  update(gameId: GameId, changes: GameArchiveUpdate): Promise<void>;
  /** 以观察到的送达顺序提交。仅首次可见的事件占用该查看者的新位置。 */
  upsertEvents(gameId: GameId, events: readonly GameArchiveEventInput[]): Promise<void>;
  /** 仅未终局的线下说书可撤销。按回放顺序原子替换完整事件、送达投影和玩家快照。 */
  rewindLiveGame(gameId: GameId, events: readonly GameArchiveEventInput[], players: readonly GameArchiveParticipantUpdate[]): Promise<void>;
  list(viewer: GameArchiveViewer, query: GameArchiveListQuery): Promise<RecordsPage<GameArchiveSummary, GameArchiveCursor>>;
  detail(viewer: GameArchiveViewer, gameId: GameId): Promise<GameArchiveDetail | undefined>;
  /** 揭示后的全量流使用独立游标。游标的 scope 与当前授权视图不同时从头开始。 */
  events(viewer: GameArchiveViewer, gameId: GameId, query: GameArchiveEventQuery): Promise<GameArchiveEventsPage | undefined>;
  interruptRunning(endedAt: number, protectedGameIds?: readonly string[]): Promise<number>;
  pruneGuests(before: number): Promise<void>;
}
