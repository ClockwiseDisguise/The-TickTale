import type { AccountEventDto, AccountProfileDto, ApiError, ClientRequest, SnapshotDto } from '@ticktale/protocol';

/** Authentication and projection belong to the application, never to the socket. */
export interface Application {
  resolveSession(cookieHeader: string | undefined): Promise<AccountProfileDto | undefined>;
  request(actor: AccountProfileDto, request: ClientRequest): Promise<unknown>;
  snapshot(actor: AccountProfileDto, roomId: string): Promise<SnapshotDto>;
  subscribeFailures(listener: (failure: OperationFailure) => void): () => void;
  subscribe(listener: (roomId: string) => void): () => void;
  /** 账号级事件（好友申请、邀请）由宿主按 accountId 投递。 */
  subscribeAccountEvents(listener: (event: AccountEvent) => void): () => void;
}

export interface OperationFailure { readonly actorId: string; readonly roomId: string; readonly requestId: string; readonly error: ApiError }
export interface AccountEvent { readonly accountId: string; readonly event: AccountEventDto }
