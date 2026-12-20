export type RoomErrorCode =
  | 'ai-model-unavailable'
  | 'invalid-room' | 'room-not-found' | 'room-closed' | 'room-started' | 'game-ended'
  | 'not-member' | 'room-full' | 'forbidden' | 'banned' | 'active-room' | 'invalid-seat' | 'seat-occupied'
  | 'role-conflict' | 'must-transfer-host' | 'must-transfer-storyteller' | 'version-conflict'
  | 'room-id-conflict' | 'wrong-room-key' | 'join-cooldown' | 'invalid-configuration'
  | 'invitation-not-available' | 'guest-not-allowed' | 'room-key-required'
  | 'invalid-script' | 'invalid-player-count' | 'invalid-role-assignment' | 'unfilled-seats'
  | 'invalid-game-setup' | 'invalid-game-command' | 'game-already-started' | 'game-not-started'
  | 'command-not-allowed' | 'wrong-phase' | 'day-ended'
  | 'invalid-nomination' | 'already-nominated' | 'nominator-dead'
  | 'decision-not-found' | 'decision-not-owner' | 'decision-closed' | 'decision-pending'
  | 'invalid-decision-answer'
  | 'game-busy' | 'invalid-game' | 'invalid-decision' | 'stale-vote' | 'invalid-request' | 'rate-limited';

/** 可预期的房间与对局失败；配置故障、插件与引擎内部错误由宿主映射为 internal-error。 */
export class RoomError extends Error {
  constructor(
    readonly code: RoomErrorCode,
    message: string,
    /** join-cooldown 时剩余的毫秒数，供宿主写 Retry-After 与前端倒计时。 */
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'RoomError';
  }
}
