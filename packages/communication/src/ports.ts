import type { AccountEventDto, AccountProfileDto, ApiError, ChatEntryDto, ClientRequest, SnapshotDto } from '@ticktale/protocol';

/** Authentication and projection belong to the application, never to the socket. */
export type ApplicationActor = Pick<AccountProfileDto, 'id' | 'displayName'>
  & Partial<Pick<AccountProfileDto, 'avatar' | 'avatarFrameId' | 'bubbleThemeId'>>;

export interface Application {
  resolveSession(cookieHeader: string | undefined): Promise<AccountProfileDto | undefined>;
  request(actor: ApplicationActor, request: ClientRequest, internal?: { chatOperationId?: string; canDeliverChat?: (game: SnapshotDto['game']) => boolean }): Promise<unknown>;
  snapshot(actor: ApplicationActor, roomId: string): Promise<SnapshotDto>;
  subscribeFailures(listener: (failure: OperationFailure) => void): () => void;
  subscribe(listener: (roomId: string) => void): () => void;
  /** 账号级事件（好友申请、邀请）由宿主按 accountId 投递。 */
  subscribeAccountEvents(listener: (event: AccountEvent) => void): () => void;
  /** 房间级聊天推送：recipients 由领域层按当前成员计算，宿主只按 accountId 过滤。 */
  subscribeChatEvents(listener: (event: ChatEvent) => void): () => void;
}

export interface OperationFailure { readonly actorId: string; readonly roomId: string; readonly requestId: string; readonly error: ApiError }
export interface AccountEvent { readonly accountId: string; readonly event: AccountEventDto }
export interface ChatEvent {
  readonly operationId?: string;
  /** Internal ordering anchor. Only counts events committed to the public journal. */
  readonly position?: { readonly publicJournalHead: number; readonly day: number; readonly phase: 'day' | 'night' };
  readonly roomId: string;
  /** 仅供 AI 运行时对齐对局；未开局时没有会话，聊天记录仍按房间继续。 */
  readonly gameId?: string;
  readonly channel: 'public' | 'direct';
  readonly recipients: readonly string[];
  readonly entry: ChatEntryDto;
}
