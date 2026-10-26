import { hash, verify } from '@node-rs/argon2';
import type { PasswordHasher } from '../ports.js';

/**
 * 密码只经 Argon2id 存储，参数显式固定（OWASP 的 19 MiB / t=2 / p=1 基线）。
 * 盐由库的密码学随机源产生并编码进摘要，不在应用层自造散列格式。
 */
export function createPasswordHasher(): PasswordHasher {
  const encode = (password: string): Promise<string> => hash(password, {
    // 库以 ambient const enum 声明这两个值，不能在本项目的 isolatedModules /
    // verbatimModuleSyntax 下取成员；数字仍受库的 Options 类型检查。
    algorithm: 2, // Argon2id
    version: 1, // V0x13（编码串里的 v=19）
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
    outputLen: 32,
  });

  return {
    hash: encode,
    async verify(password, encoded) {
      if (encoded === undefined) {
        await encode(password);
        return false;
      }
      // 损坏的存储摘要是基础设施问题，不吞成“密码错误”。
      return verify(encoded, password);
    },
  };
}
