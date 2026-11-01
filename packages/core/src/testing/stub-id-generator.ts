import type { GameId, RoomId } from '../domain/ids.js';
import type { IdGenerator } from '../ports/id-generator.js';

/**
 * 给测试用的 `IdGenerator`，结果固定、每次跑都一样：游戏 id 从 `g1` 起计数，
 * 房号从 `100001` 起按六位数字递增（房间层只接受 100000–999999），
 * 断言里可以直接写死 id。想互不干扰的测试，各自建一个生成器就行。
 */
export function createStubIdGenerator(): IdGenerator {
  let games = 0;
  let rooms = 100000;

  return {
    gameId: () => `g${++games}` as GameId,
    roomId: () => String(++rooms) as RoomId,
  };
}
