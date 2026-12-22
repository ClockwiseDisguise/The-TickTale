import { z } from 'zod';
import { ROOM_CODE_PATTERN, ROOM_KEY_PATTERN, normalizeRoomTitle } from '@ticktale/core';

/** id 的完整字符规则；路径型 DTO 需要内嵌 id 时复用同一份，避免规则漂移。 */
export const identifierSource = '[A-Za-z0-9_-]{1,128}';

/** 网络 id 是有限长字符串，不引入 core 的品牌类型或运行时对象。 */
export const identifierSchema = z.string().regex(new RegExp(`^${identifierSource}$`));

/** 房号、密钥与标题的规则源在 core，协议层只把同一规则包成 schema。 */
export const roomCodeSchema = z.string().regex(ROOM_CODE_PATTERN);
export const roomKeySchema = z.string().regex(ROOM_KEY_PATTERN);
/** 输入预检与房间域共用 core 的 normalizeRoomTitle；规范化后的值仍由房间域写入。 */
export const roomTitleInputSchema = z.string().refine((value) => normalizeRoomTitle(value) !== null, 'invalid room title');
/** 公开快照里的标题必须已经是规范化形式。 */
export const roomTitleSchema = z.string().refine((value) => normalizeRoomTitle(value) === value, 'invalid room title');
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
