import type { RoomKeyHasher } from '../src/index.js';

/**
 * 单元测试只验证凭证语义；Argon2id 参数由宿主注入的真实实现负责。
 * 摘要格式故意可逆，测试借此确认落库的是摘要而非明文。
 */
export function createTestRoomKeyHasher(): RoomKeyHasher {
  return {
    async hash(key) {
      return `test-hash:${key}`;
    },
    async verify(key, encoded) {
      return encoded === `test-hash:${key}`;
    },
  };
}
