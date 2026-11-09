import { z } from 'zod';

/** id 的完整字符规则；路径型 DTO 需要内嵌 id 时复用同一份，避免规则漂移。 */
export const identifierSource = '[A-Za-z0-9_-]{1,128}';

/** 网络 id 是有限长字符串，不引入 core 的品牌类型或运行时对象。 */
export const identifierSchema = z.string().regex(new RegExp(`^${identifierSource}$`));

/** 房号固定六位数字；服务端只生成 100000–999999，请求侧只校验形状。 */
export const roomCodeSchema = z.string().regex(/^\d{6}$/);

/** 房间密钥是 4–16 位可见 ASCII；不允许空白，原文只用于摘要校验。 */
export const roomKeySchema = z.string().regex(/^[\x21-\x7e]{4,16}$/);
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
