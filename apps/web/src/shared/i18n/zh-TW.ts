import { Converter } from 'opencc-js/cn2t';
import { isCatalogCharacter } from './characters';
import { zhCN } from './zh-CN';
import '../../styles/zh-TW.css';

const convert = Converter({ from: 'cn', to: 'twp' });
const terms: Record<string, string> = {
  '登錄': '登入', '註銷帳號': '刪除帳號', '賬號': '帳號', '頭像': '大頭貼',
  '設置': '設定', '鼠標': '滑鼠', '用戶名': '使用者名稱', '用戶': '使用者', '反饋': '意見回饋',
  '房間密鑰': '房間密碼', '鏈接': '連結', '點擊': '點選', '加載': '載入', '服務器': '伺服器',
  '自定義': '自訂', '刷新': '重新整理', '屏幕': '螢幕', '保存': '儲存',
};
const words = new RegExp(Object.keys(terms).join('|'), 'g');

export function traditional(text: string): string {
  return /[\u3400-\u9fff]/.test(text) ? convert(text).replace(words, word => terms[word]!) : text;
}

// Only convert the template. Nicknames, user titles and other substitutions are opaque.
function template(fn: (...args: unknown[]) => unknown) {
  return (...args: unknown[]) => {
    const values = args.map((value, i) => typeof value === 'string' ? '\uE000' + i + '\uE001' : value);
    const result = fn(...values);
    return typeof result === 'string'
      ? traditional(result).replace(/\uE000(\d+)\uE001/g, (_, index) => String(args[Number(index)]))
      : result;
  };
}

function localize(value: unknown): unknown {
  if (typeof value === 'string') return traditional(value);
  if (typeof value === 'function') return template(value as (...args: unknown[]) => unknown);
  if (Array.isArray(value)) return value.map(localize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, localize(item)]));
  }
  return value;
}

export const zhTW: typeof zhCN = {
  ...localize(zhCN) as typeof zhCN,
  t: traditional,
  label: traditional,
  ability: role => isCatalogCharacter(role.id) ? traditional(role.text) : role.text,
  scriptName: (id, name) => /^(tb|bmr|snv|ngj|hide-and-seek|trust|everyone-can-play|boozling|uncertain-death|old-friends|catfishing)$/.test(id)
    ? traditional(name) : name,
};
