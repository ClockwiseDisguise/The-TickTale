import type { AccountEvent, Application } from '@ticktale/communication';
import type { ServerRoomAdministration } from '../../application/records/room-history.js';
import type { AdminGuestUsageQuery, AdminGuestUsageResponse, AdminUsageQuery, AdminUsageResponse } from '@ticktale/protocol';
import type { FriendInvitationService } from '../../application/friends/friend-invitations.js';
import type { RoomGuests } from '../../application/rooms/guest-sessions.js';
import type { createSinglePlayerService } from '../../application/simulator/single-player.js';
import type { createGuestStorytellers } from '../../application/simulator/guest-storyteller.js';
import type { CaptchaService } from '../../application/accounts/captcha/captcha-service.js';
import type { AccountServices } from '../../application/accounts/services.js';
import type { ServerConfig } from '../../infrastructure/env.js';
import type { ReleaseGate } from '../../infrastructure/release-gate.js';
import type { Logger } from '../../infrastructure/logger.js';

export type HttpConfig = Pick<ServerConfig,
  | 'storage' | 'cookieName' | 'secureCookies' | 'corsOrigins'
  | 'bodyLimitBytes' | 'avatarBodyLimitBytes' | 'aiSettingsBodyLimitBytes'
  | 'authRateLimit' | 'admissionRateLimit' | 'friendsRateLimit' | 'adminRateLimit' | 'aiSettingsRateLimit' | 'recordsRateLimit'
  | 'scriptsRateLimit'
>;

export interface HttpDependencies extends HttpConfig, Omit<AccountServices, 'verifyAccountPassword'> {
  readonly readUsage?: (input: AdminUsageQuery) => Promise<AdminUsageResponse>;
  readonly readGuestUsage?: (input: AdminGuestUsageQuery) => Promise<AdminGuestUsageResponse>;
  readonly readNetworks?: import('./routes/admin.js').AdminHttpDeps['readNetworks'];
  readonly voiceService?: ReturnType<typeof import('../../application/voice/public-voice.js').createPublicVoice>;
  readonly llmTraceRetentionDays?: number;
  readonly now?: () => number;
  readonly application?: Application;
  readonly roomGuests?: RoomGuests;
  readonly socketTickets?: Pick<ReturnType<typeof import('./socket-tickets.js').createSocketTickets>, 'issue'>;
  readonly roomInvites?: Pick<import('@ticktale/room').RoomManager, 'access' | 'share' | 'preview'>;
  readonly release?: ReleaseGate;
  readonly singlePlayer?: ReturnType<typeof createSinglePlayerService>;
  readonly guestStorytellers?: ReturnType<typeof createGuestStorytellers>;
  /** 房间运行时未装配时，后台房间接口返回 404。 */
  readonly roomAdministration?: ServerRoomAdministration;
  /** 邀请依附于内存房间；HTTP 宿主没有房间运行时时可以缺省。 */
  readonly invitations?: FriendInvitationService;
  readonly publishAccountEvent?: (event: AccountEvent) => void;
  readonly captcha: CaptchaService;
  readonly logger?: Logger;
}
