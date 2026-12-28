import { publicRoleAssetId, publicRoleDescription } from '@ticktale/content/roles';
import { customScriptRoleIdSchema } from '@ticktale/protocol';

export type ScriptRoster = { name: string; roles: readonly string[] };
export const MAX_SCRIPT_BYTES = 1024 * 1024;

// 集石按英文名中的空格与连字符生成 id。只记录无法从本站图鉴 id 直接还原的拼写。
const gstoneIds = new Map([
  'fortune_teller', 'scarlet_woman', 'tea_lady', 'devils_advocate', 'snake_charmer',
  'town_crier', 'evil_twin', 'pit-hag', 'fang_gu', 'no_dashii', 'bounty_hunter',
  'cult_leader', 'poppy_grower', 'high_priestess', 'village_idiot', 'plague_doctor',
  'organ_grinder', 'al-hadikhia', 'lil_monsta', 'lord_of_typhon',
].map(id => [publicRoleAssetId(id), id]));

function roleId(value: string) {
  const id = value.trim().replace(/['’"]/g, '').toLowerCase();
  // 部分集石剧本带 _gstone 后缀。仅转换目录内的角色，保留未知 id 供工坊导出。
  const base = id.replace(/_gstone$/, '');
  if (base !== id && publicRoleDescription(base)) return publicRoleAssetId(base);
  return publicRoleAssetId(id).replace(/ /g, '_');
}

export function parseScriptJson(text: string, filename = '') {
  if (new Blob([text]).size > MAX_SCRIPT_BYTES) throw new Error('剧本文件不能超过 1 MB。');
  let entries: unknown;
  try { entries = JSON.parse(text.trim()); }
  catch { throw new Error('JSON 格式有误，请检查括号、引号和逗号。'); }
  if (!Array.isArray(entries)) throw new Error('请导入集石剧本工具导出的角色数组。');

  let name = filename.replace(/\.json$/i, '');
  const roles = new Set<string>();
  let duplicates = 0;
  for (const [index, entry] of entries.entries()) {
    const raw: unknown = typeof entry === 'string' ? entry : entry?.id;
    if (raw === '_meta') {
      if (typeof entry.name === 'string' && entry.name.trim()) name = entry.name;
      continue;
    }
    const id = typeof raw === 'string' ? roleId(raw) : '';
    if (!customScriptRoleIdSchema.safeParse(id).success) {
      throw new Error(`第 ${index + 1} 项缺少有效的角色 id，请检查该项。`);
    }
    if (roles.has(id)) duplicates++;
    roles.add(id);
    if (roles.size > 100) throw new Error('每个剧本最多支持 100 名不同的角色，请减少角色后重试。');
  }
  if (!roles.size) throw new Error('剧本中没有角色，请至少添加一名角色。');
  const title = name.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, '').trim();
  return { name: [...title].slice(0, 64).join(''), roles: [...roles], duplicates };
}

export function scriptFileStem(name: string) {
  const title = name.trim().replace(/[<>:"/\\|?*]/g, '_').replace(/[. ]+$/, '') || '未命名剧本';
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(title) ? `_${title}` : title;
}

/** 集石从文件名读取标题，文件内仅含角色 id，按原顺序写出。 */
export function exportScriptJson({ name, roles }: ScriptRoster) {
  const filename = `${scriptFileStem(name)}.json`;
  const entries = roles.map(role => {
    const id = publicRoleAssetId(role);
    return { id: gstoneIds.get(id) ?? id.toLowerCase() };
  });
  return { filename, json: JSON.stringify(entries) };
}
