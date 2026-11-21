import type { AccountEvent, Application } from '@ticktale/communication';
import type { RoomAdministration } from '@ticktale/room';
import type { FriendInvitationService } from '../application/services/friend-invitations.js';
import type { createSinglePlayerService } from '../application/services/single-player.js';
import type { createSoloGameService } from '../application/services/solo-game.js';
import type { CaptchaService } from '../captcha/captcha-service.js';
import type { AccountServices } from '../composition/services.js';
import type { ServerConfig } from '../config/env.js';
import type { ReleaseGate } from '../release/gate.js';
import type { Logger } from '../logger.js';

export type HttpConfig = Pick<ServerConfig,
  | 'registrationMode' | 'storage' | 'cookieName' | 'secureCookies' | 'corsOrigins'
  | 'bodyLimitBytes' | 'avatarBodyLimitBytes' | 'aiSettingsBodyLimitBytes'
  | 'authRateLimit' | 'friendsRateLimit' | 'adminRateLimit' | 'aiSettingsRateLimit' | 'recordsRateLimit'
>;

export interface HttpDependencies extends HttpConfig, AccountServices {
  readonly application?: Application;
  readonly release?: ReleaseGate;
  readonly singlePlayer?: ReturnType<typeof createSinglePlayerService>;
  readonly soloGame?: ReturnType<typeof createSoloGameService>;
  /** 房间运行时未装配时，后台房间接口返回 404。 */
  readonly roomAdministration?: RoomAdministration;
  /** 邀请依附于内存房间；HTTP 宿主没有房间运行时时可以缺省。 */
  readonly invitations?: FriendInvitationService;
  readonly publishAccountEvent?: (event: AccountEvent) => void;
  readonly captcha: CaptchaService;
  readonly logger?: Logger;
}
