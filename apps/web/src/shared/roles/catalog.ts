import { allRoleDescriptions, editionRoles, publicRoleDescription, type Category } from '@ticktale/content/roles';

export type { Category };
export { roleCategoryNames as CATEGORY_NAMES } from '@ticktale/content/roles';
export interface Role {
  id: string; name: string; category: Category; text: string; icon: string;
}
export const ROLES: Role[] = allRoleDescriptions.map(role => ({ ...role, icon: `/char-avatar/${role.id}.webp` }));
const rolesByKey = new Map(ROLES.map(role => [role.id, role]));
export const roleById = (id?: string) => id ? rolesByKey.get(id) ?? rolesByKey.get(publicRoleDescription(id)?.id ?? '') : undefined;
interface ScriptPreset {
  id: string; name: string; icon: string; subtitle: string; roles: readonly string[];
  minPlayers: number; maxPlayers: number;
}
const playerRange = { minPlayers: 5, maxPlayers: 15 };
export const SCRIPTS: readonly ScriptPreset[] = [
  { id: 'tb', name: '暗流涌动', icon: '/compact/script-icon/Tb.webp', subtitle: '初入小镇的经典剧本，信息、醉毒与伪装在此交锋。', roles: editionRoles.tb, ...playerRange },
  { id: 'bmr', name: '黯月初升', icon: '/compact/script-icon/Bmr.webp', subtitle: '死亡与守护瞬息万变，真凶藏在多变的夜色之中。', roles: editionRoles.bmr, ...playerRange },
  { id: 'snv', name: '梦殒春宵', icon: '/compact/script-icon/Snv.webp', subtitle: '流言、疯狂与信息博弈交织，每句话都值得推敲。', roles: editionRoles.snv, ...playerRange },
];

/** 剧本库里的自定义剧本没有专属图标，统一使用这一张。 */
export const CUSTOM_SCRIPT_ICON = '/compact/script-icon/custom-script.webp';

/** Older server rooms use the full edition id; the artwork uses the catalogue id. */
export function scriptById(id: string) {
  const aliases: Record<string, string> = { 'trouble-brewing': 'tb', 'bad-moon-rising': 'bmr', 'sects-and-violets': 'snv' };
  return SCRIPTS.find(script => script.id === (aliases[id] ?? id));
}
