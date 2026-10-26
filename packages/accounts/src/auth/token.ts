import { createHash, randomBytes } from 'node:crypto';
import type { SessionTokens } from '../ports.js';

/** 不透明的 256 位会话令牌；SHA-256 只处理高熵令牌，绝不拿来散列密码。 */
export function createSessionTokens(): SessionTokens {
  return {
    create: () => randomBytes(32).toString('base64url'),
    digest: (token) => createHash('sha256').update(token).digest('hex'),
  };
}
