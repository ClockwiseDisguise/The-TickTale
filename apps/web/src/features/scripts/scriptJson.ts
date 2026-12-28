import {
  allRoleDescriptions, normalizeRoleSearch, publicRoleAssetId, publicRoleDescription, publicRoleNameAliases, roleCategoryNames,
} from '@ticktale/content/roles';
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

// 社区角色表中的旧拼写与华灯英文名，仅用于导入。版本号可能代表另一套能力。
const roleAliases = new Map([
  ['ballonist', 'balloonist'], ['dayangren', 'dagengren'], ['favoredconsort', 'chongfei'],
  ['magistrate', 'tixingguan'], ['messenger', 'yishi'], ['envoy', 'shijie'],
  ['tyrant', 'baojun'], ['guhuo', 'guhuoniao'], ['sycophant', 'jianning'],
]);
for (const role of allRoleDescriptions) {
  const id = publicRoleAssetId(role.id);
  for (const name of [role.name, ...publicRoleNameAliases(id)]) {
    roleAliases.set(normalizeRoleSearch(name.normalize('NFKC')), id);
  }
}

// botc-translations 的语言与地区前缀。不能简单截掉任意下划线前的内容。
const translationLocales = new Set([
  'ar_ar', 'de_de', 'en_gb', 'en_uk', 'en_us', 'es_es', 'fa_ir', 'fil_ph', 'fr_fr', 'hu_hu', 'it_it',
  'ja_ja', 'ja_jp', 'kw_kw', 'nl_nl', 'pl_pl', 'pt_br', 'pt_pt', 'ru_ru', 'sv_se', 'tr_tr', 'zh_cn', 'zh_tw',
]);
const ruleTeams = new Set(['a jinxed', 'jinx', 'jinxed', 'special_rule']);

function knownRoleId(value: unknown) {
  if (typeof value !== 'string') return;
  const id = value.normalize('NFKC').trim().toLowerCase().replace(/['‘’"]/g, '').replace(/[‐‑‒–—]/g, '-');
  // 仅在命中目录时移除工具标记，避免截断自制角色的原始 ID。
  const base = id.replace(/^([a-z]{2,3}[_-][a-z]{2})_/, (prefix, locale: string) =>
    translationLocales.has(locale.replace('-', '_')) ? '' : prefix).replace(/(?:_gstone|_?button)$/, '');
  if (publicRoleDescription(base)) return publicRoleAssetId(base);
  return roleAliases.get(normalizeRoleSearch(base));
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function decodeJson(text: string): unknown {
  try { return JSON.parse(text.trim()); }
  catch { throw new Error('JSON 格式有误，请检查括号、引号和逗号。'); }
}

const rosterKeys = ['roles', 'characters', 'script', 'content'];

function scriptSource(data: unknown, filename: string) {
  const fallback = filename.replace(/\.json$/i, '');
  if (Array.isArray(data)) return { entries: data as unknown[], name: fallback };
  if (isObject(data)) {
    // 只接收单份名单，避免把多个剧本或夜序数组拼到一起。
    const sources = isObject(data.script) ? [data, data.script] : [data];
    let roster: { entries: unknown[]; name: string } | undefined;
    for (const source of sources) {
      for (const key of rosterKeys) {
        const value = source[key];
        // BotC Scripts 的 content 也可以是序列化后的数组。
        const entries = key === 'content' && typeof value === 'string' && value.trimStart().startsWith('[')
          ? decodeJson(value) : value;
        if (!Array.isArray(entries)) continue;
        if (roster) throw new Error('找到多个角色数组，请一次只导入一份剧本。');
        const name = [source.name, source.title, data.name, data.title]
          .find((field): field is string => typeof field === 'string' && !!field.trim());
        roster = { entries, name: name ?? fallback };
      }
    }
    if (roster) return roster;
  }
  throw new Error('请导入角色数组，或包含 roles、characters、script、content 之一的剧本对象。');
}

function resolveRole(raw: unknown, item: Record<string, unknown>, team: string) {
  // 旧版工具以 20236_122 等编号作为 id，把真实角色写在 name_id。
  const known = knownRoleId(raw)
    ?? (typeof raw === 'string' && /^\d+_\d+$/.test(raw.trim()) ? knownRoleId(item.name_id) : undefined);
  if (known) return { id: known, candidate: known };

  const named = knownRoleId(item.name);
  const role = named && publicRoleDescription(named);
  const sameName = role && (!team || team === role.category || team === roleCategoryNames[role.category]) ? named : undefined;
  // 缺少 ID 时可直接用已知名称。显式提供的陌生 ID 保持原有校验，匹配建议交给用户确认。
  const id = raw === undefined ? sameName ?? ''
    : typeof raw === 'string' ? raw.trim().replace(/['’"]/g, '').toLowerCase().replace(/ /g, '_') : '';
  return { id, candidate: sameName ?? id };
}

export function parseScriptJson(text: string, filename = '') {
  if (new Blob([text]).size > MAX_SCRIPT_BYTES) throw new Error('剧本文件不能超过 1 MB。');
  const source = scriptSource(decodeJson(text), filename);
  let name = source.name;
  // 保留按原 ID 导入的结果。陌生 ID 只有用户确认后才会按名称替换。
  const roles = new Map<string, string>();
  let duplicates = 0;
  let ignoredRules = 0;
  for (const [index, entry] of source.entries.entries()) {
    const item = isObject(entry) ? entry : {};
    const raw = typeof entry === 'string' ? entry
      : item.id ?? item.roleId ?? item.role_id ?? item.characterId ?? item.character_id ?? item.name_id;
    if (typeof raw === 'string' && raw.trim().toLowerCase() === '_meta') {
      if (typeof item.name === 'string' && item.name.trim()) name = item.name;
      continue;
    }
    const team = typeof item.team === 'string' ? item.team.trim().toLowerCase() : '';
    if (ruleTeams.has(team)) {
      ignoredRules++;
      continue;
    }
    if (rosterKeys.some(key => Array.isArray(item[key]))) {
      throw new Error('角色列表中包含其他剧本，请一次只导入一份剧本。');
    }
    const { id, candidate } = resolveRole(raw, item, team);
    if (!customScriptRoleIdSchema.safeParse(id).success) {
      throw new Error(`第 ${index + 1} 项缺少有效的角色 ID 或可识别的角色名，请检查该项。`);
    }
    if (roles.has(id)) {
      duplicates++;
      if (roles.get(id) !== candidate) roles.set(id, id);
    } else roles.set(id, candidate);
    if (roles.size > 100) throw new Error('每个剧本最多支持 100 名不同的角色，请减少角色后重试。');
  }
  if (!roles.size) throw new Error('剧本中没有角色，请至少添加一名角色。');
  const title = name.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, '').trim();
  const matches = [...roles].filter(([id, candidate]) => id !== candidate);
  const byName = [...new Set(roles.values())];
  return {
    name: [...title].slice(0, 64).join(''), roles: [...roles.keys()], duplicates,
    ...(ignoredRules && { ignoredRules }),
    ...(matches.length && { byName: { roles: byName, duplicates: duplicates + roles.size - byName.length, matches } }),
  };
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
