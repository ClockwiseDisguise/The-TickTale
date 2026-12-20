import { allRoleDescriptions, allRoleIndexEntries, builtInScripts, type BuiltInScript, publicRoleDescription, type Category } from '@ticktale/content/roles';
import { WIKI_ORIGIN } from '@ticktale/content/wiki-reference';

export type { Category };
export { roleCategoryNames as CATEGORY_NAMES } from '@ticktale/content/roles';
export interface Role {
  id: string; name: string; category: Category; text: string; icon: string;
}
export const ROLES: Role[] = allRoleDescriptions.map(role => ({ ...role, icon: `/char-avatar/${role.id}.webp` }));
const rolesByKey = new Map(ROLES.map(role => [role.id, role]));
export const roleById = (id?: string) => id ? rolesByKey.get(id) ?? rolesByKey.get(publicRoleDescription(id)?.id ?? '') : undefined;
export interface ScriptPreset extends BuiltInScript {
  icon: string;
  subtitle: string;
  originalName?: string;
  editionNote?: string;
  source?: string;
  previewOnly?: boolean;
}

const wikiSource = (name: string) => `${WIKI_ORIGIN}/index.php?title=${encodeURIComponent(name)}`;
const recommendations = 'https://bloodontheclocktower.com/pages/custom-scripts';
const artwork: Record<string, Pick<ScriptPreset, 'icon' | 'subtitle' | 'originalName' | 'editionNote' | 'source'>> = {
  tb: { icon: '/compact/script-icon/Tb.webp', subtitle: '初入小镇的经典剧本，信息、醉毒与伪装在此交锋。' },
  bmr: { icon: '/compact/script-icon/Bmr.webp', subtitle: '死亡与守护瞬息万变，真凶藏在多变的夜色之中。' },
  snv: { icon: '/compact/script-icon/Snv.webp', subtitle: '流言、疯狂与信息博弈交织，每句话都值得推敲。' },
  ngj: {
    icon: '/compact/script-icon/ngj.webp', originalName: 'No Greater Joy',
    subtitle: 'Steven Medway 的小型剧本。用首夜线索和每日信息追查小恶魔。',
    source: 'https://wiki.biligame.com/bloodontheclocktower/无上愉悦',
  },
  afff: { icon: '/compact/script-icon/afff.webp', subtitle: '集石钟楼百科快速上手系列。提防哥布林的宣称和异端分子颠倒胜负的能力。' },
  'hide-and-seek': {
    icon: '/compact/script-icon/hide-and-seek.webp', originalName: 'Hide & Seek',
    subtitle: 'Narninian 与 Zaba 的混板。巡山人寻找落难少女，爪牙也在寻找她。', source: 'https://www.botcscripts.com/script/69/6.1.0',
  },
  'over-the-river': { icon: '/compact/script-icon/over-the-river.webp', subtitle: 'Andrew Nathenson 的小型剧本。祖母的线索能否经得起间谍的伪装？', source: recommendations },
  trust: {
    icon: '/compact/script-icon/trust.webp', originalName: 'Trust',
    subtitle: 'Milk 的剧本。魔术师混在邪恶阵营的见面名单里，提线木偶却以为自己是好人。',
    source: 'https://www.botcscripts.com/script/754/2.0.0',
  },
  'everyone-can-play': {
    icon: '/compact/script-icon/everyone-can-play.webp', originalName: 'Everyone Can Play',
    subtitle: 'Ben Burns 的入门混板。钟表匠和祖母带来首夜线索，赌徒可以用性命验证猜想。',
    source: 'https://www.botcscripts.com/script/1945/1.0.2',
  },
  boozling: {
    icon: '/compact/script-icon/boozling.webp', originalName: 'Boozling',
    subtitle: 'Lau 的剧本。哲学家借走能力，食人族继承能力。今晚谁还能相信自己的消息？',
    source: 'https://www.botcscripts.com/script/173/9.0.0',
  },
  'uncertain-death': {
    icon: '/compact/script-icon/uncertain-death.webp', originalName: 'Uncertain Death',
    subtitle: 'Matt 的剧本。普卡的毒延迟发作，刺客也能在夜里动手。谁造成了今晨的死亡？',
    source: 'https://www.botcscripts.com/script/68/1.0.1',
  },
  'old-friends': {
    icon: '/compact/script-icon/old-friends.webp',
    subtitle: '老许与王鑫的天津城市赛剧本。小恶魔能传位，方古能转化外来者，涡流让镇民得知假消息。',
    source: 'https://wiki.biligame.com/jbzlbwgwjcygf/旧日熟识',
  },
  catfishing: {
    icon: '/compact/script-icon/catfishing.webp', originalName: 'Catfishing',
    subtitle: 'Emily 的进阶剧本。麻脸巫婆改变角色，方古寻找外来者。昨天的推断今天还成立吗？',
    editionNote: '24 角色版，不含失忆者和可选旅行者。',
    source: 'https://wiki.biligame.com/jbzlbwgwjcygf/瓦釜雷鸣v11.1.1',
  },
};
export const SCRIPTS: readonly ScriptPreset[] = builtInScripts.map(script => ({
  ...script, source: wikiSource(script.name), ...artwork[script.id]!,
}));
export const BASE_SCRIPTS = SCRIPTS.filter(script => script.kind === 'base');

const editionNames = { experimental: '实验性角色', 'huadeng-1': '华灯初上', 'huadeng-2': '山雨欲来' };
const roleSources = new Map(allRoleIndexEntries.map(({ id, edition, englishName }) => {
  const label = edition === 'base'
    ? BASE_SCRIPTS.filter(script => script.roles.includes(id)).map(script => script.name).join(' / ')
    : editionNames[edition];
  return [id, { label, englishName }];
}));
export const roleSourceLabel = (id: string) => roleSources.get(id)?.label;

const normalizeSearch = (value: string) => value.normalize('NFC').toLowerCase().replace(/[\s·・-]/g, '');
/** 剧本编辑器按名称、来源和 ID 查询，百科还可以按能力查找。 */
export function matchesRoleSearch(role: Pick<Role, 'id' | 'name'>, query: string, ability = '') {
  const needle = normalizeSearch(query);
  if (!needle) return true;
  const source = roleSources.get(publicRoleDescription(role.id)?.id ?? role.id);
  return [role.name, role.id, source?.englishName, source?.label, ability]
    .some(field => field && normalizeSearch(field).includes(needle));
}

/** 剧本库里的自定义剧本没有专属图标，统一使用这一张。 */
export const CUSTOM_SCRIPT_ICON = '/compact/script-icon/custom-script.webp';

export const WIKI_SCRIPTS: readonly ScriptPreset[] = [
  ...SCRIPTS,
  {
    id: 'luf', name: '窃窃私语', kind: 'official', source: wikiSource('窃窃私语'), icon: '/compact/script-icon/luf.webp',
    subtitle: '利维坦给小镇留下五天时间。善良阵营必须谨慎决定每一次处决。', minPlayers: 5, maxPlayers: 6,
    roles: ['Balloonist', 'Savant', 'Amnesiac', 'Fisherman', 'Artist', 'Cannibal', 'Mutant', 'Lunatic', 'Widow', 'Goblin', 'Leviathan'],
    previewOnly: true,
  },
  {
    id: 'garden', name: '游园惊梦', kind: 'official',
    source: 'https://wiki.biligame.com/bloodontheclocktower/%E6%B8%B8%E5%9B%AD%E6%83%8A%E6%A2%A6', icon: CUSTOM_SCRIPT_ICON,
    subtitle: '在有限的天数内梳理信息，找出隐藏的恶魔。', minPlayers: 7, maxPlayers: 15,
    roles: ['Amnesiac', 'Atheist', 'Noble', 'Knight', 'Steward', 'Puzzlemaster', 'Snitch', 'Marionette', 'Leviathan', 'Riot'],
    previewOnly: true,
  },
  {
    id: 'tomb', name: '无名之墓', kind: 'official',
    source: 'https://wiki.biligame.com/bloodontheclocktower/%E6%97%A0%E5%90%8D%E4%B9%8B%E5%A2%93', icon: CUSTOM_SCRIPT_ICON,
    subtitle: '镇民能力强大，直接线索却很少，需要从行动结果推断身份。', minPlayers: 7, maxPlayers: 15,
    roles: ['Cannibal', 'Fisherman', 'Pixie', 'Insomniac', 'Golem', 'Boomdandy', 'Psychopath', 'Alhadikhia', 'Senator', 'Shugenja', 'Zealot', 'Summoner'],
    previewOnly: true,
  },
  {
    id: 'haunted-house', name: '凶宅魅影', kind: 'official',
    source: 'https://wiki.biligame.com/bloodontheclocktower/%E5%87%B6%E5%AE%85%E9%AD%85%E5%BD%B1', icon: CUSTOM_SCRIPT_ICON,
    subtitle: '多种角色会改变常规规则，适合熟悉角色交互的玩家。', minPlayers: 7, maxPlayers: 15,
    roles: ['Lycanthrope', 'King', 'Choirboy', 'Magician', 'Poppygrower', 'Huntsman', 'Mole', 'Heretic', 'Politician', 'Damsel', 'Goblin', 'Legion', 'Beekeeper', 'Scholar', 'Hwisp'],
    previewOnly: true,
  },
];

/** Older server rooms use the full edition id; the artwork uses the catalogue id. */
export function scriptById(id: string) {
  const aliases: Record<string, string> = { 'trouble-brewing': 'tb', 'bad-moon-rising': 'bmr', 'sects-and-violets': 'snv' };
  return SCRIPTS.find(script => script.id === (aliases[id] ?? id));
}
