import type { LiveAccountProfileDto as AccountProfileDto, LiveClientRequest as ClientRequest, LiveSnapshotDto } from '@ticktale/protocol';

/** Authentication and projection belong to the application, never to the socket. */
export interface LiveApplication {
  resolveSession(cookieHeader: string | undefined): Promise<AccountProfileDto | undefined>;
  request(actor: AccountProfileDto, request: ClientRequest): Promise<unknown>;
  snapshot(actor: AccountProfileDto, roomId: string): Promise<LiveSnapshotDto>;
  subscribe(listener: (roomId: string) => void): () => void;
}
