import { randomInt, randomUUID } from 'node:crypto';

export const CAPTCHA_TTL_MS = 5 * 60_000;
const CAPTCHA_LENGTH = 5;
// 去掉 0/O、1/I 等易混字符，与前端演示的字母表一致。
const CAPTCHA_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_CHALLENGES = 10_000;

export type CaptchaErrorCode = 'captcha-invalid' | 'captcha-expired';

/** 验证码挑战是反自动化边界，不属于账号领域；HTTP 宿主按 code 映射响应。 */
export class CaptchaError extends Error {
  override readonly name = 'CaptchaError';

  constructor(readonly code: CaptchaErrorCode, message: string) {
    super(message);
  }
}

export interface IssuedCaptcha {
  readonly id: string;
  /** 明文只留在服务端与图像渲染之间，不进入 HTTP 响应。 */
  readonly code: string;
  readonly expiresAt: number;
}

export interface CaptchaService {
  issue(): IssuedCaptcha;
  /** 校验即销毁；错误答案也消耗挑战，避免同一图形被反复试错。 */
  consume(id: string, answer: string): void;
}

export interface CaptchaServiceOptions {
  readonly now?: () => number;
  readonly ttlMs?: number;
}

export function createCaptchaService(options: CaptchaServiceOptions = {}): CaptchaService {
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs ?? CAPTCHA_TTL_MS;
  const challenges = new Map<string, Challenge>();

  return {
    issue() {
      if (challenges.size >= MAX_CHALLENGES) prune(challenges, now());
      const code = Array.from(
        { length: CAPTCHA_LENGTH },
        () => CAPTCHA_ALPHABET[randomInt(CAPTCHA_ALPHABET.length)]!,
      ).join('');
      const issued = { id: randomUUID(), code, expiresAt: now() + ttlMs };
      challenges.set(issued.id, { code, expiresAt: issued.expiresAt });
      return issued;
    },

    consume(id, answer) {
      const challenge = challenges.get(id);
      challenges.delete(id);
      if (!challenge || challenge.expiresAt <= now()) {
        throw new CaptchaError('captcha-expired', 'captcha has expired');
      }
      if (challenge.code.toLowerCase() !== answer.toLowerCase()) {
        throw new CaptchaError('captcha-invalid', 'captcha is invalid');
      }
    },
  };
}

interface Challenge {
  readonly code: string;
  readonly expiresAt: number;
}

function prune(challenges: Map<string, Challenge>, now: number): void {
  for (const [id, entry] of challenges) if (entry.expiresAt <= now) challenges.delete(id);
  // 饱和时清空过期项后仍满，宁可短暂放宽也不让内存成为攻击面。
  if (challenges.size >= MAX_CHALLENGES) challenges.clear();
}
