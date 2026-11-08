import { AccountError } from '../errors.js';

const CONTROL_CHARACTERS = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

/** 搜索词只做长度与可见字符校验；匹配方式是用户名前缀或昵称包含。 */
export function normalizeFriendSearchQuery(value: string): string {
  const query = value.normalize('NFC').trim();
  if ([...query].length < 1 || [...query].length > 32 || CONTROL_CHARACTERS.test(query)) {
    throw new AccountError('invalid-friend-search', 'invalid friend search query');
  }
  return query;
}

/** 申请附言可省略；空白视同未填写，最长 80 码点。 */
export function normalizeFriendRequestMessage(value: string | undefined): string | null {
  if (value === undefined) return null;
  const message = value.normalize('NFC').trim();
  if (message.length === 0) return null;
  if ([...message].length > 80 || CONTROL_CHARACTERS.test(message)) {
    throw new AccountError('invalid-friend-request', 'invalid friend request message');
  }
  return message;
}
