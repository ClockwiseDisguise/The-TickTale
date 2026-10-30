export { PROTOCOL_VERSION } from './version.js';
export { accountProfileSchema, avatarDataUrlSchema, AVATAR_DATA_URL_MAX_LENGTH } from './dto/account.js';
export type { AccountProfileDto } from './dto/account.js';
export { roomMemberSchema, roomViewSchema, roomSummarySchema, spectatorVisibilitySchema } from './dto/room.js';
export type { RoomMemberDto, RoomViewDto, RoomSummaryDto, SpectatorVisibilityDto } from './dto/room.js';
export {
  registerRequestSchema, loginRequestSchema, updateDisplayNameRequestSchema, updateAvatarRequestSchema,
  registerResponseSchema, currentAccountResponseSchema, loginResponseSchema, logoutResponseSchema,
  captchaChallengeSchema,
} from './rest/auth.js';
export type {
  RegisterRequest, LoginRequest, LoginResponse, UpdateDisplayNameRequest, UpdateAvatarRequest, CaptchaChallenge,
} from './rest/auth.js';
export {
  createRoomRequestSchema, roomRequestSchema, sitRequestSchema, memberRequestSchema,
  assignSeatRequestSchema, setVisibilityRequestSchema, listRoomsRequestSchema,
  roomResponseSchema, listRoomsResponseSchema,
} from './rest/rooms.js';
export type {
  CreateRoomRequest, RoomRequest, SitRequest, MemberRequest, AssignSeatRequest,
  SetVisibilityRequest, ListRoomsRequest,
} from './rest/rooms.js';
export { apiErrorCodeSchema, apiErrorSchema, errorResponseSchema } from './errors.js';
export type { ApiErrorCode, ApiError } from './errors.js';
export {
  clientRequestSchema, clientMessageSchema, serverResponseSchema, serverMessageSchema,
  roomEventSchema, ackSchema,
} from './envelope.js';
export type { ClientRequest, ClientMessage, ServerResponse, ServerMessage, RoomEvent, Ack } from './envelope.js';
