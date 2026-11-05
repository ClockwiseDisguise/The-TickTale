export { PROTOCOL_VERSION } from './version.js';
export { accountProfileSchema, avatarDataUrlSchema, AVATAR_DATA_URL_MAX_LENGTH } from './dto/account.js';
export type { AccountProfileDto } from './dto/account.js';
export { roomMemberSchema, roomViewSchema, roomSummarySchema, spectatorVisibilitySchema } from './dto/room.js';
export type { RoomMemberDto, RoomViewDto, RoomSummaryDto, SpectatorVisibilityDto } from './dto/room.js';
export { roomCodeSchema, roomKeySchema } from './schemas/common.js';
export {
  GAME_LOG_TYPES, knownGameLogTypeSchema, gameLogTypeSchema, gameLogSourceSchema, gameLogVisibilitySchema,
  gameLogEntrySchema, logPlayerRefSchema, nominationRecordSchema, gameVerdictSchema, gameDayStateSchema, gamePhaseSchema,
  gameStatusSchema, alignmentSchema, roleIdSchema, publicPlayerViewSchema, playerSelfViewSchema,
  storytellerPlayerViewSchema, publicGameViewSchema, playerGameViewSchema, storytellerGameViewSchema,
  gameViewSchema, publicClaimCommandSchema, publicClaimLogClaimSchema, publicClaimLogDataSchema,
  gameCommandSchema, gameCommandRequestSchema,
  decisionIdSchema, decisionKindSchema, pendingDecisionSchema, decisionAnswerRequestSchema,
  decisionAbandonRequestSchema,
} from './dto/game.js';
export type {
  GamePhaseDto, GameStatusDto, AlignmentDto, RoleIdDto, GameLogTypeDto, GameLogEntryDto, NominationRecordDto,
  GameVerdictDto, GameDayStateDto, PublicPlayerViewDto, PlayerSelfViewDto, StorytellerPlayerViewDto,
  PublicGameViewDto, PlayerGameViewDto, StorytellerGameViewDto, GameViewDto,
  PublicClaimCommandDto, PublicClaimLogClaimDto, PublicClaimLogDataDto, GameCommandDto,
  GameCommandRequest, DecisionIdDto, DecisionKindDto, PendingDecisionDto, DecisionAnswerRequest,
  DecisionAbandonRequest,
} from './dto/game.js';
export {
  registerRequestSchema, loginRequestSchema, updateDisplayNameRequestSchema, updateAvatarRequestSchema,
  registerResponseSchema, currentAccountResponseSchema, loginResponseSchema, logoutResponseSchema,
  captchaChallengeSchema,
} from './rest/auth.js';
export type {
  RegisterRequest, LoginRequest, LoginResponse, UpdateDisplayNameRequest, UpdateAvatarRequest, CaptchaChallenge,
} from './rest/auth.js';
export {
  createRoomRequestSchema, joinRoomRequestSchema, roomRequestSchema, sitRequestSchema, memberRequestSchema,
  assignSeatRequestSchema, setVisibilityRequestSchema, listRoomsRequestSchema,
  roomResponseSchema, listRoomsResponseSchema,
} from './rest/rooms.js';
export type {
  CreateRoomRequest, JoinRoomRequest, RoomRequest, SitRequest, MemberRequest, AssignSeatRequest,
  SetVisibilityRequest, ListRoomsRequest,
} from './rest/rooms.js';
export { apiErrorCodeSchema, apiErrorSchema, errorResponseSchema } from './errors.js';
export type { ApiErrorCode, ApiError } from './errors.js';
export {
  clientRequestSchema, clientMessageSchema, serverResponseSchema, serverMessageSchema,
  roomEventSchema, gameUpdatedEventSchema, gameDecisionPendingEventSchema, gameEventSchema,
  roomStartResponseSchema, okResponseSchema, ackSchema,
} from './envelope.js';
export type {
  ClientRequest, ClientMessage, ServerResponse, ServerMessage, RoomEvent, GameUpdatedEvent,
  GameDecisionPendingEvent, GameEvent, RoomStartResponse, OkResponse, Ack,
} from './envelope.js';

/** Prototype transport adapter. Production game/room contracts above remain independent. */
export { accountProfileSchema as liveAccountProfileSchema } from './dto/live-account.js';
export type { AccountProfileDto as LiveAccountProfileDto } from './dto/live-account.js';
export {
  roomMemberSchema as liveRoomMemberSchema, roomViewSchema as liveRoomViewSchema,
  roomSummarySchema as liveRoomSummarySchema,
} from './dto/live-room.js';
export type {
  RoomMemberDto as LiveRoomMemberDto, RoomViewDto as LiveRoomViewDto, RoomSummaryDto as LiveRoomSummaryDto,
} from './dto/live-room.js';
export {
  registerRequestSchema as liveRegisterRequestSchema, loginRequestSchema as liveLoginRequestSchema,
  updateDisplayNameRequestSchema as liveUpdateDisplayNameRequestSchema, updateAvatarRequestSchema as liveUpdateAvatarRequestSchema,
  registerResponseSchema as liveRegisterResponseSchema, currentAccountResponseSchema as liveCurrentAccountResponseSchema,
  loginResponseSchema as liveLoginResponseSchema,
} from './rest/live-auth.js';
export type {
  RegisterRequest as LiveRegisterRequest, LoginRequest as LiveLoginRequest, LoginResponse as LiveLoginResponse,
  UpdateDisplayNameRequest as LiveUpdateDisplayNameRequest, UpdateAvatarRequest as LiveUpdateAvatarRequest,
} from './rest/live-auth.js';
export {
  createRoomRequestSchema as liveCreateRoomRequestSchema, roomRequestSchema as liveRoomRequestSchema,
  sitRequestSchema as liveSitRequestSchema, memberRequestSchema as liveMemberRequestSchema,
  assignSeatRequestSchema as liveAssignSeatRequestSchema, setVisibilityRequestSchema as liveSetVisibilityRequestSchema,
  listRoomsRequestSchema as liveListRoomsRequestSchema, roomResponseSchema as liveRoomResponseSchema,
  listRoomsResponseSchema as liveListRoomsResponseSchema,
} from './rest/live-rooms.js';
export type {
  CreateRoomRequest as LiveCreateRoomRequest, RoomRequest as LiveRoomRequest, SitRequest as LiveSitRequest,
  MemberRequest as LiveMemberRequest, AssignSeatRequest as LiveAssignSeatRequest,
  SetVisibilityRequest as LiveSetVisibilityRequest, ListRoomsRequest as LiveListRoomsRequest,
} from './rest/live-rooms.js';
export { apiErrorCodeSchema as liveApiErrorCodeSchema, apiErrorSchema as liveApiErrorSchema, errorResponseSchema as liveErrorResponseSchema } from './live-errors.js';
export type { ApiErrorCode as LiveApiErrorCode, ApiError as LiveApiError } from './live-errors.js';
export {
  clientRequestSchema as liveClientRequestSchema, clientMessageSchema as liveClientMessageSchema,
  serverResponseSchema as liveServerResponseSchema, serverMessageSchema as liveServerMessageSchema,
  roomEventSchema as liveRoomEventSchema, sessionEventSchema as liveSessionEventSchema,
  removalEventSchema as liveRemovalEventSchema, ackSchema as liveAckSchema,
} from './live-envelope.js';
export type {
  ClientRequest as LiveClientRequest, ClientMessage as LiveClientMessage, ServerResponse as LiveServerResponse,
  ServerMessage as LiveServerMessage, RoomEvent as LiveRoomEvent, SessionEvent as LiveSessionEvent,
  RemovalEvent as LiveRemovalEvent, Ack as LiveAck,
} from './live-envelope.js';
export {
  liveRoleSchema, liveDecisionSchema, livePlayerSchema, liveLogSchema, liveVotingSchema,
  liveGameSchema, liveSnapshotSchema, gameActionSchema, liveRequestPayloadSchemas, acceptedSchema, authStateSchema,
} from './dto/live.js';
export type { LiveRoleDto, LiveDecisionDto, LivePlayerDto, LiveLogDto, LiveVotingDto, LiveGameDto, LiveSnapshotDto, GameActionDto } from './dto/live.js';
