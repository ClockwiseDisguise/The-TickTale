import { RoomError } from './errors.js';
import type { Room, RoomState } from './room.js';

/**
 * 房间生命周期的五条迁移：开局、终局、关闭、首夜失败回滚与会话丢失回收。
 *
 * `lobby → playing → finished → closed` 是正常路径；`playing → lobby` 只用于
 * 首夜失败后回滚配置，`playing → closed`（reclaim）只用于对局无法继续的房间
 * （会话缺失或网关已封）；`lobby → closed`（最后一名成员离开）与
 * `finished → closed`（房主收场）共用关闭迁移。
 */
export type RoomTransition = 'start' | 'finish' | 'close' | 'rollback' | 'reclaim';

/** 房内操作对状态的要求；`closed` 拒绝读取，其余状态都可读。 */
export type RoomAction = 'lobby' | 'game' | 'read' | 'close';

const ROOM_STATES: readonly string[] = ['lobby', 'playing', 'finished', 'closed'];

/** 状态来自存储边界；编译期已穷尽，运行时仍要挡住脏数据。 */
function assertRoomState(state: RoomState): void {
  if (!ROOM_STATES.includes(state)) {
    throw new RoomError('invalid-configuration', `unknown room state ${String(state)}`);
  }
}

function stateError(state: Exclude<RoomState, 'lobby'>): RoomError {
  switch (state) {
    case 'playing':
      return new RoomError('room-started', 'game has already started');
    case 'finished':
      return new RoomError('game-ended', 'game has ended');
    case 'closed':
      return new RoomError('room-closed', 'room is closed');
  }
}

/** 纯迁移函数：不合法时抛出与房间现有错误面一致的 `RoomError` 码。 */
export function roomTransition(from: RoomState, transition: RoomTransition): RoomState {
  assertRoomState(from);
  switch (transition) {
    case 'start':
      switch (from) {
        case 'lobby':
          return 'playing';
        case 'playing':
          throw new RoomError('room-started', 'game has already started');
        case 'finished':
          throw new RoomError('game-ended', 'game has ended');
        case 'closed':
          throw new RoomError('room-closed', 'room is closed');
      }
    case 'finish':
      switch (from) {
        case 'playing':
          return 'finished';
        case 'finished':
          throw new RoomError('game-ended', 'game has ended');
        case 'lobby':
          throw new RoomError('game-not-started', 'the game has not started');
        case 'closed':
          throw new RoomError('room-closed', 'room is closed');
      }
    case 'close':
      switch (from) {
        case 'lobby':
        case 'finished':
          return 'closed';
        case 'playing':
          throw new RoomError('room-started', 'finish the game before closing the room');
        case 'closed':
          throw new RoomError('room-closed', 'room is closed');
      }
    case 'rollback':
      switch (from) {
        case 'playing':
          return 'lobby';
        case 'lobby':
        case 'finished':
        case 'closed':
          throw new RoomError('invalid-configuration', `cannot roll back a ${from} room`);
      }
    case 'reclaim':
      switch (from) {
        case 'playing':
          return 'closed';
        case 'lobby':
        case 'finished':
        case 'closed':
          throw new RoomError('invalid-configuration', `cannot reclaim a ${from} room`);
      }
  }
}

/** 在房间草稿上落实迁移；只改 `status`，版本与时间戳仍由调用方盖戳。 */
export function transitionRoom(room: Room, transition: RoomTransition): RoomState {
  const next = roomTransition(room.status, transition);
  room.status = next;
  return next;
}

/** 操作门禁：所有读写入口在进入业务规则前先过这一道。 */
export function assertRoomAction(room: Room, action: RoomAction): void {
  assertRoomState(room.status);
  switch (action) {
    case 'lobby':
      if (room.status !== 'lobby') throw stateError(room.status);
      return;
    case 'game':
      if (room.status === 'playing') return;
      if (room.status === 'lobby') throw new RoomError('game-not-started', 'the game has not started');
      throw stateError(room.status);
    case 'read':
      if (room.status !== 'closed') return;
      throw new RoomError('room-closed', 'room is closed');
    case 'close':
      if (room.status === 'lobby' || room.status === 'finished') return;
      if (room.status === 'playing') {
        throw new RoomError('room-started', 'finish the game before closing the room');
      }
      throw new RoomError('room-closed', 'room is closed');
  }
}
