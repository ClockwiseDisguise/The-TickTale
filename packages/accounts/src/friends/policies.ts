import { AccountError } from '../errors.js';
import { MAX_FRIEND_REMARK_CODE_POINTS } from './friendship.js';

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

/** 备注留空即清除；NFC 去空白后最多 24 码点，拒绝控制字符。 */
export function normalizeFriendRemark(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const remark = value.normalize('NFC').trim();
  if (remark.length === 0) return null;
  if ([...remark].length > MAX_FRIEND_REMARK_CODE_POINTS || CONTROL_CHARACTERS.test(remark)) {
    throw new AccountError('invalid-friend-remark', 'invalid friend remark');
  }
  return remark;
}
