/**
 * 房间文本、密钥与房号的唯一规则来源。协议层、房间域与前端校验都从这里引用，
 * 避免各层各写一份正则或长度上限而逐渐漂移。
 */
export const ROOM_TITLE_MAX_CODE_POINTS = 64;
export const CHAT_MESSAGE_MAX_CODE_POINTS = 300;
/** 同时用于模型输出的 JSON Schema。NFC 和码点长度由 isVisibleText 校验。 */
export const VISIBLE_TEXT_PATTERN = /^(?!\s)(?![\s\S]*\s$)[^\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]+$/u;

/** 只校验原文，不替发送者修剪或改写。先按 UTF-16 长度排除超长输入。 */
export function isVisibleText(value: string, maxCodePoints: number): boolean {
  return value.length <= maxCodePoints * 2 && VISIBLE_TEXT_PATTERN.test(value)
    && value === value.normalize('NFC')
    && (value.length <= maxCodePoints || [...value].length <= maxCodePoints);
}

/** 标题规范化：去首尾空白并做 NFC；控制符按原始输入判定，纯空白视为无效。 */
export function normalizeRoomTitle(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const title = value.trim().normalize('NFC');
  if (!title || [...title].length > ROOM_TITLE_MAX_CODE_POINTS || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) return null;
  return title;
}

export const ROOM_KEY_MIN_LENGTH = 4;
export const ROOM_KEY_MAX_LENGTH = 16;
export const ROOM_KEY_SOURCE = `[\\x21-\\x7e]{${ROOM_KEY_MIN_LENGTH},${ROOM_KEY_MAX_LENGTH}}`;
/** 房间密钥是 4–16 位可见 ASCII；不允许空白，原文只用于摘要校验。 */
export const ROOM_KEY_PATTERN = new RegExp(`^${ROOM_KEY_SOURCE}$`);
export function isRoomKey(value: unknown): value is string {
  return typeof value === 'string' && ROOM_KEY_PATTERN.test(value);
}

export const ROOM_CODE_LENGTH = 6;
export const ROOM_CODE_SOURCE = `\\d{${ROOM_CODE_LENGTH}}`;
/** 房号固定六位数字；服务端只生成 100000–999999，请求侧只校验形状。 */
export const ROOM_CODE_PATTERN = new RegExp(`^${ROOM_CODE_SOURCE}$`);
export function isRoomCode(value: unknown): value is string {
  return typeof value === 'string' && ROOM_CODE_PATTERN.test(value);
}

const generatedRoomCodePattern = new RegExp(`^[1-9]\\d{${ROOM_CODE_LENGTH - 1}}$`);
export function isGeneratedRoomCode(value: unknown): value is string {
  return typeof value === 'string' && generatedRoomCodePattern.test(value);
}
