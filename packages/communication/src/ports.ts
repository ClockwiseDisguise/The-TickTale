import type { AccountEventDto, AccountProfileDto, ApiError, ChatEntryDto, ClientRequest, GameDto, GameActionDto, JournalPageDto, SnapshotDto, VotingDto } from '@ticktale/protocol';

/** Authentication and projection belong to the application, never to the socket. */
export type ApplicationActor = Pick<AccountProfileDto, 'id' | 'displayName'>
  & Partial<Pick<AccountProfileDto, 'username' | 'guest' | 'avatar' | 'avatarFrameId' | 'bubbleThemeId' | 'cardBackId'>>;

export interface Application {
  resolveSession(cookieHeader: string | undefined): Promise<AccountProfileDto | undefined>;
  request(actor: ApplicationActor, request: ClientRequest): Promise<unknown>;
  bindSeatActions(actor: ApplicationActor, roomId: string, gameId: string, seat: number): BoundSeatActions;
  bindSeatChat(actor: ApplicationActor, roomId: string, operation: SeatChatOperation, route: SeatChatRoute): {
    send(body: string, canDeliver: (game: SnapshotDto['game']) => boolean): Promise<SeatChatReceipt>;
    lookup(): Promise<SeatChatReceipt | undefined>;
  };
  snapshot(actor: ApplicationActor, roomId: string): Promise<SnapshotDto>;
  /** Server-only current-seat history and delivery. There is no corresponding client request. */
  bindSeatHistory(actor: ApplicationActor, roomId: string, gameId: string, seat: number): SeatBinding;
  subscribeFailures(listener: (failure: OperationFailure) => void): () => void;
  subscribe(listener: (roomId: string) => void): () => void;
  /** 账号级事件（好友申请、邀请）由宿主按 accountId 投递。 */
  subscribeAccountEvents(listener: (event: AccountEvent) => void): () => void;
  /** 房间级聊天推送：recipients 由领域层按当前成员计算，宿主只按 accountId 过滤。 */
  subscribeChatEvents(listener: (event: ChatEvent) => void): () => void;
}

type SeatChatSpeaker = number | { readonly kind: 'storyteller' | 'spectator'; readonly id: string; readonly name: string };
type GrimoirePlayers = NonNullable<NonNullable<GameDto['grimoire']>['players']>;

export type AuthorizedSeatEvent = { readonly publishOrder: number } & (
  | { readonly kind: 'chat'; readonly id: string; readonly day: number; readonly phase: GameDto['phase'];
      readonly channel?: 'evil';
      readonly from: SeatChatSpeaker; readonly to?: SeatChatSpeaker; readonly entry: ChatEntryDto }
  | { readonly kind: 'journal'; readonly entry: JournalPageDto['entries'][number]; readonly grimoire?: readonly GrimoirePlayers[number][] }
  | { readonly kind: 'vote'; readonly id: string; readonly day: number; readonly nominator: number; readonly nominee: number;
      readonly raised: boolean; readonly useDeadVote: boolean; readonly votes?: number }
  | { readonly kind: 'role-action'; readonly id: string; readonly night: number; readonly roleId: string;
      readonly state: 'received' | 'completed' }
);

type SeatSnapshot = Pick<GameDto, 'dayNumber' | 'phase' | 'dayStage' | 'pendingNomination' | 'butlerVote' | 'tallyConcealed'>
  & Partial<Pick<GameDto, 'pendingExecution' | 'nominations'>> & {
  readonly self: Pick<NonNullable<GameDto['self']>, 'seat' | 'role' | 'alignment' | 'remaining' | 'dayPolicy'>;
  readonly players: readonly Pick<GameDto['players'][number], 'seat' | 'alive' | 'deadVoteAvailable'>[];
  readonly voting: (Pick<VotingDto, 'nominator' | 'nominee' | 'threshold' | 'visibility'>
    & Partial<Pick<VotingDto, 'order' | 'cursor'>> & {
    readonly ballots: readonly Pick<VotingDto['ballots'][number], 'seat' | 'raised' | 'counted' | 'votes'>[];
  }) | null;
};

export interface AuthorizedSeatHistory {
  readonly head: number;
  readonly game: SeatSnapshot | null;
  readonly names: readonly { readonly seat: number; readonly name: string }[];
  readonly events: readonly AuthorizedSeatEvent[];
}

export interface SeatBinding {
  readonly seat: number;
  /** Matching the bound append-only history head skips record materialization. Self and names are always current. */
  read(knownHead?: number): Promise<AuthorizedSeatHistory>;
  /** Live authorized chat carries its record. A notification without a record requests a fresh history read. */
  subscribe(listener: (event?: AuthorizedSeatEvent) => void): () => void;
}

export interface OperationFailure { readonly actorId: string; readonly roomId: string; readonly requestId: string; readonly error: ApiError }
export interface AccountEvent { readonly accountId: string; readonly event: AccountEventDto }
export interface SeatChatOperation { readonly gameId: string; readonly seat: number; readonly operationId: string }
export type SeatChatRoute = { readonly channel: 'public' | 'evil' } | { readonly channel: 'direct'; readonly peerAccountId: string };
export interface SeatChatReceipt {
  readonly gameId: string;
  readonly playerId: string;
  readonly operationId: string;
  readonly accepted: true;
  readonly channel: 'public' | 'direct' | 'evil';
  readonly peerAccountId?: string;
  readonly entryId: string;
  readonly seq: number;
}
export interface ChatEvent {
  readonly receipt?: SeatChatReceipt;
  readonly operationId?: string;
  /** Internal ordering anchor. Only counts events committed to the public journal. */
  readonly position?: { readonly publicJournalHead: number; readonly day: number; readonly phase: 'day' | 'night' };
  readonly roomId: string;
  /** 仅供 AI 运行时对齐对局；未开局时没有会话，聊天记录仍按房间继续。 */
  readonly gameId?: string;
  readonly channel: 'public' | 'direct' | 'evil';
  readonly recipients: readonly string[];
  readonly entry: ChatEntryDto;
}


export type SeatActionCommand =
  | { type: 'decision.answer'; decisionId: string; answer: readonly number[] | string | null }
  | { type: 'vote.set'; voteId: string; raised: boolean; useDeadVote: boolean; votes?: number }
  | { type: 'nominate'; nominee: number }
  | Extract<GameActionDto, {type: 'privateVisit'}>
  | { type: 'publicClaim'; claim: { type: 'slayer' | 'moonchild'; target: number; intentId: string } }
  | { type: 'publicClaim'; intentId: string; claim: { type: 'custom'; tag: string; text: string } }
  | { type: 'publicClaim'; intentId: string; claim: { type: 'roleGuess'; guesses: readonly { target: number; role: string }[] } }
  | { type: 'publicClaim'; intentId: string; claim: { type: 'teamGuess'; guesses: readonly { target: number; team: 'minion'|'demon' }[] } }
  | { type: 'grimoire.open' | 'grimoire.finish'; grantId: string };

export type SeatActionReceipt = Pick<SeatChatReceipt, 'gameId' | 'playerId' | 'operationId' | 'accepted'>;
export interface BoundSeatActions {
  execute(operationId: string, command: SeatActionCommand, valid: (game: GameDto) => boolean): {
    accepted: Promise<SeatActionReceipt>;
    completed: Promise<void>;
  };
  lookup(operationId: string): Promise<SeatActionReceipt | 'unknown' | 'rejected'>;
}
