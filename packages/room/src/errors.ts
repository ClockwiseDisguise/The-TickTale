export type RoomErrorCode =
  | 'invalid-room' | 'room-not-found' | 'room-closed' | 'not-member' | 'room-full'
  | 'forbidden' | 'banned' | 'invalid-seat' | 'seat-occupied' | 'role-conflict'
  | 'must-transfer-host' | 'must-transfer-storyteller' | 'version-conflict'
  | 'room-id-conflict' | 'invalid-configuration' | 'game-busy' | 'game-not-started'
  | 'invalid-game' | 'invalid-decision' | 'stale-vote';

/** 可预期的大厅失败；配置/id 生成故障由宿主映射为 internal-error，不直接回传。 */
export class RoomError extends Error {
  constructor(readonly code: RoomErrorCode, message: string) {
    super(message);
    this.name = 'RoomError';
  }
}
