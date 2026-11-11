import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { AccountId } from '@ticktale/core';
import type { CredentialCipher } from '../ports.js';

const VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

export const CREDENTIAL_KEY_BYTES = KEY_BYTES;

/**
 * AES-256-GCM；密文格式 v1.<iv>.<tag>.<ciphertext>，各段为无填充 base64url。
 * AAD 使用账号 id，防止把一条配置的密文挪到另一个账号下复用。
 */
export function createCredentialCipher(key: Uint8Array): CredentialCipher {
  if (key.length !== KEY_BYTES) throw new Error(`credential key must be ${KEY_BYTES} bytes`);
  const keyBytes = Buffer.from(key);

  return {
    encrypt(accountId: AccountId, plaintext: string) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', keyBytes, iv);
      cipher.setAAD(Buffer.from(accountId, 'utf8'));
      const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      const tag = cipher.getAuthTag();
      return [
        VERSION,
        iv.toString('base64url'),
        tag.toString('base64url'),
        ciphertext.toString('base64url'),
      ].join('.');
    },

    decrypt(accountId: AccountId, sealed: string) {
      const parts = sealed.split('.');
      if (parts.length !== 4 || parts[0] !== VERSION) throw new Error('unsupported credential ciphertext');
      const iv = decode(parts[1]!);
      const tag = decode(parts[2]!);
      const ciphertext = decode(parts[3]!);
      if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new Error('invalid credential ciphertext');
      const decipher = createDecipheriv('aes-256-gcm', keyBytes, iv);
      decipher.setAAD(Buffer.from(accountId, 'utf8'));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    },
  };
}

function decode(segment: string): Buffer {
  if (!/^[A-Za-z0-9_-]*$/.test(segment)) throw new Error('invalid credential ciphertext');
  return Buffer.from(segment, 'base64url');
}
