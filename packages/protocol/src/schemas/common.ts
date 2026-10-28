import { z } from 'zod';

/** 网络 id 是有限长字符串，不引入 core 的品牌类型或运行时对象。 */
export const identifierSchema = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);
export const timestampSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const sequenceSchema = timestampSchema;

/** 公开文本不接受控制符；按码点设上限，不把补充平面字符拆成两个字。 */
export function visibleTextSchema(maxCodePoints: number) {
  return z.string().min(1).max(maxCodePoints * 2).refine(
    (value) => value === value.trim() && value === value.normalize('NFC')
      && [...value].length <= maxCodePoints && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value),
    'invalid display text',
  );
}
