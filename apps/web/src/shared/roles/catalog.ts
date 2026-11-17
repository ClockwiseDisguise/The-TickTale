import { publicRoleDescriptions, type Category } from '@ticktale/characters/reference';

export type { Category };
export { roleCategoryNames as CATEGORY_NAMES } from '@ticktale/characters/reference';
export interface Role {
  id: string; name: string; category: Category; text: string; icon: string;
}
export const ROLES: Role[] = publicRoleDescriptions.map(role => ({ ...role, icon: `/char-avatar/${role.id}.webp` }));
export const roleById = (id?: string) => ROLES.find(item => item.id === id);
export const SCRIPTS = [
  { id: 'tb', name: '暗流涌动', icon: '/compact/script-icon/Tb.webp', subtitle: '平静小镇下，暗流已经涌动。', roles: ROLES.slice(0, 22).map(r => r.id) },
  { id: 'bmr', name: '黯月初升', icon: '/compact/script-icon/Bmr.webp', subtitle: '死亡并非终点，也不总是事实。', roles: ROLES.slice(22, ROLES.findIndex(r => r.id === 'Clockmaker')).map(r => r.id) },
  { id: 'snv', name: '梦殒春宵', icon: '/compact/script-icon/Snv.webp', subtitle: '在迷梦与疯狂之间，寻找真相。', roles: ROLES.slice(ROLES.findIndex(r => r.id === 'Clockmaker')).map(r => r.id) },
];

/** Older server rooms use the full edition id; the artwork uses the catalogue id. */
export function scriptById(id: string) {
  const aliases: Record<string, string> = { 'trouble-brewing': 'tb', 'bad-moon-rising': 'bmr', 'sects-and-violets': 'snv' };
  return SCRIPTS.find(script => script.id === (aliases[id] ?? id));
}
