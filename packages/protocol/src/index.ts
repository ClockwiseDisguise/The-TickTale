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
