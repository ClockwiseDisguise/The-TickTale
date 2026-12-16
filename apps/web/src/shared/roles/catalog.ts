import { allRoleDescriptions, builtInScripts, type BuiltInScript, publicRoleDescription, type Category } from '@ticktale/content/roles';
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
  source?: string;
  previewOnly?: boolean;
  previewNote?: string;
}

const wikiSource = (name: string) => `${WIKI_ORIGIN}/index.php?title=${encodeURIComponent(name)}`;
const recommendations = 'https://bloodontheclocktower.com/pages/custom-scripts';
const artwork: Record<string, Pick<ScriptPreset, 'icon' | 'subtitle' | 'source'>> = {
  tb: { icon: '/compact/script-icon/Tb.webp', subtitle: '初入小镇的经典剧本，信息、醉毒与伪装在此交锋。' },
  bmr: { icon: '/compact/script-icon/Bmr.webp', subtitle: '死亡与守护瞬息万变，真凶藏在多变的夜色之中。' },
  snv: { icon: '/compact/script-icon/Snv.webp', subtitle: '流言、疯狂与信息博弈交织，每句话都值得推敲。' },
  ngj: { icon: '/char-avatar/Clockmaker.webp', subtitle: 'Steven Medway 的小型剧本。用首夜线索和每日信息追查小恶魔。' },
  afff: { icon: '/char-avatar/Organgrinder.webp', subtitle: '集石钟楼百科快速上手系列。提防哥布林的宣称和异端分子颠倒胜负的能力。' },
  'hide-and-seek': { icon: '/char-avatar/Ojo.webp', subtitle: 'Narninian 与 Zaba 的混板。巡山人寻找落难少女，爪牙也在寻找她。', source: recommendations },
  'over-the-river': { icon: '/char-avatar/Grandmother.webp', subtitle: 'Andrew Nathenson 的小型剧本。祖母的线索能否经得起间谍的伪装？', source: recommendations },
};
export const SCRIPTS: readonly ScriptPreset[] = builtInScripts.map(script => ({
  ...script, source: wikiSource(script.name), ...artwork[script.id]!,
}));
export const BASE_SCRIPTS = SCRIPTS.filter(script => script.kind === 'base');

/** 剧本库里的自定义剧本没有专属图标，统一使用这一张。 */
export const CUSTOM_SCRIPT_ICON = '/compact/script-icon/custom-script.webp';

function introduction(id: string, name: string, subtitle: string): ScriptPreset {
  return {
    id, name, subtitle, kind: 'official', source: wikiSource(name), icon: CUSTOM_SCRIPT_ICON,
    minPlayers: 7, maxPlayers: 15, roles: [], previewOnly: true, previewNote: '暂未收录完整角色表，仅展示剧本简介。',
  };
}

export const WIKI_SCRIPTS: readonly ScriptPreset[] = [
  ...SCRIPTS,
  {
    id: 'luf', name: '窃窃私语', kind: 'official', source: wikiSource('窃窃私语'), icon: '/char-avatar/Leviathan.webp',
    subtitle: '利维坦给小镇留下五天时间。善良阵营必须谨慎决定每一次处决。', minPlayers: 5, maxPlayers: 6,
    roles: ['Balloonist', 'Savant', 'Amnesiac', 'Fisherman', 'Artist', 'Cannibal', 'Mutant', 'Lunatic', 'Widow', 'Goblin', 'Leviathan'],
    previewOnly: true, previewNote: '当前版本暂不支持失忆者，仅供预览。',
  },
  introduction('garden', '游园惊梦', '在有限的天数内梳理信息，找出隐藏的恶魔。'),
  introduction('tomb', '无名之墓', '镇民能力强大，直接线索却很少，需要从行动结果推断身份。'),
  introduction('haunted-house', '凶宅魅影', '多种角色会改变常规规则，适合熟悉角色交互的玩家。'),
];

/** Older server rooms use the full edition id; the artwork uses the catalogue id. */
export function scriptById(id: string) {
  const aliases: Record<string, string> = { 'trouble-brewing': 'tb', 'bad-moon-rising': 'bmr', 'sects-and-violets': 'snv' };
  return SCRIPTS.find(script => script.id === (aliases[id] ?? id));
}
