import type { AccountProfileDto, ApiError, ClientRequest, SnapshotDto } from '@ticktale/protocol';

/** Authentication and projection belong to the application, never to the socket. */
export interface Application {
  resolveSession(cookieHeader: string | undefined): Promise<AccountProfileDto | undefined>;
  request(actor: AccountProfileDto, request: ClientRequest): Promise<unknown>;
  snapshot(actor: AccountProfileDto, roomId: string): Promise<SnapshotDto>;
  subscribeFailures(listener: (failure: OperationFailure) => void): () => void;
  subscribe(listener: (roomId: string) => void): () => void;
}

export interface OperationFailure { readonly actorId: string; readonly roomId: string; readonly requestId: string; readonly error: ApiError }
