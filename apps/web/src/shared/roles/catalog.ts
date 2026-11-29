import { editionRoles, publicRoleDescriptions, type Category } from '@ticktale/content/roles';

export type { Category };
export { roleCategoryNames as CATEGORY_NAMES } from '@ticktale/content/roles';
export interface Role {
  id: string; name: string; category: Category; text: string; icon: string;
}
export const ROLES: Role[] = publicRoleDescriptions.map(role => ({ ...role, icon: `/char-avatar/${role.id}.webp` }));
export const roleById = (id?: string) => ROLES.find(item => item.id === id);
export const SCRIPTS = [
  { id: 'tb', name: '暗流涌动', icon: '/compact/script-icon/Tb.webp', subtitle: '初入小镇的经典剧本，信息、醉毒与伪装在此交锋。', roles: editionRoles.tb },
  { id: 'bmr', name: '黯月初升', icon: '/compact/script-icon/Bmr.webp', subtitle: '死亡与守护瞬息万变，真凶藏在多变的夜色之中。', roles: editionRoles.bmr },
  { id: 'snv', name: '梦殒春宵', icon: '/compact/script-icon/Snv.webp', subtitle: '流言、疯狂与信息博弈交织，每句话都值得推敲。', roles: editionRoles.snv },
];

/** Older server rooms use the full edition id; the artwork uses the catalogue id. */
export function scriptById(id: string) {
  const aliases: Record<string, string> = { 'trouble-brewing': 'tb', 'bad-moon-rising': 'bmr', 'sects-and-violets': 'snv' };
  return SCRIPTS.find(script => script.id === (aliases[id] ?? id));
}
