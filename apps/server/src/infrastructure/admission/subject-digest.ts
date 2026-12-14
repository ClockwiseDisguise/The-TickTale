import { createHmac } from 'node:crypto';
import type { SubjectDigest } from '@ticktale/accounts';

/**
 * 摘要必须与 `registration_subjects.subject_digest` 的 64 位小写 hex 约束一致；
 * 插件版本不进摘要，否则递增版本会静默重置「一学号一账号」的占用。
 * 密钥是 base64 编码的 32 字节主密钥，必须先解码再作 HMAC 密钥（与
 * `createCredentialCipher` 一致）：直接拿 base64 文本当密钥时，带与不带填充的同一把密钥
 * 会算出不同摘要，等同一次静默的密钥轮换，让已存占用全部失效。
 */
export function createSubjectDigest(key: string): SubjectDigest {
  const decoded = Buffer.from(key, 'base64');
  return {
    compute(pluginId, subject) {
      return createHmac('sha256', decoded).update(`${pluginId}\u0000${subject}`, 'utf8').digest('hex');
    },
  };
}
