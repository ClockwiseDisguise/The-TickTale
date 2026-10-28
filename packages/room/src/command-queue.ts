import type { RoomId } from '@ticktale/core';

export interface RoomCommandQueue {
  run<T>(roomId: RoomId, command: () => T | Promise<T>): Promise<T>;
}

/**
 * 同一房间等上一条命令完整结束才开始下一条；不同房间互不等待。
 * 失败只拒绝该调用方，队尾始终可继续；空闲时移除尾指针，不积累历史房间。
 * 后续 GameSession 可复用这条队列，不能在已排队命令内部再次等待同房间队列。
 */
export function createRoomCommandQueue(): RoomCommandQueue {
  const tails = new Map<RoomId, Promise<void>>();
  return {
    run<T>(roomId: RoomId, command: () => T | Promise<T>) {
      const previous = tails.get(roomId) ?? Promise.resolve();
      const result = previous.then(command);
      const tail = result.then(() => {}, () => {});
      tails.set(roomId, tail);
      void tail.then(() => { if (tails.get(roomId) === tail) tails.delete(roomId); });
      return result;
    },
  };
}
