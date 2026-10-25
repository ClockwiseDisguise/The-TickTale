import type { GameId, RoomId } from '../domain/ids.js';
import type { IdGenerator } from '../ports/id-generator.js';

/**
 * 给测试用的 `IdGenerator`，结果固定、每次跑都一样：每种 id 都从 1 开始数，前面挂个固定前缀，
 * 所以断言里可以直接写死 id（"g1"、"room1" 之类）。
 * 想互不干扰的测试，各自建一个生成器就行。
 */
export function createStubIdGenerator(): IdGenerator {
  let games = 0;
  let rooms = 0;

  return {
    gameId: () => `g${++games}` as GameId,
    roomId: () => `room${++rooms}` as RoomId,
  };
}
