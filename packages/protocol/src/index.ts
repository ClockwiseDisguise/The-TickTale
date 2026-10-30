export { PROTOCOL_VERSION } from './version.js';
export { accountProfileSchema } from './dto/account.js';
export type { AccountProfileDto } from './dto/account.js';
export { roomMemberSchema, roomViewSchema, roomSummarySchema, spectatorVisibilitySchema } from './dto/room.js';
export type { RoomMemberDto, RoomViewDto, RoomSummaryDto, SpectatorVisibilityDto } from './dto/room.js';
export {
  registerRequestSchema, loginRequestSchema, updateDisplayNameRequestSchema,
  registerResponseSchema, currentAccountResponseSchema, loginResponseSchema, logoutResponseSchema,
} from './rest/auth.js';
export type { RegisterRequest, LoginRequest, LoginResponse, UpdateDisplayNameRequest } from './rest/auth.js';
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
  roomEventSchema, sessionEventSchema, ackSchema,
} from './envelope.js';
export type { ClientRequest, ClientMessage, ServerResponse, ServerMessage, RoomEvent, SessionEvent, Ack } from './envelope.js';
export {
  liveRoleSchema, liveDecisionSchema, livePlayerSchema, liveLogSchema, liveVotingSchema,
  liveGameSchema, liveSnapshotSchema, gameActionSchema, liveRequestPayloadSchemas, acceptedSchema, authStateSchema,
} from './dto/live.js';
export type { LiveRoleDto, LiveDecisionDto, LivePlayerDto, LiveLogDto, LiveVotingDto, LiveGameDto, LiveSnapshotDto, GameActionDto } from './dto/live.js';
