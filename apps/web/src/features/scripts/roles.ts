import { getCopy } from '../../shared/i18n';
import { characterName, createCharacterRegistry, officialCharacters } from '@ticktale/characters';
import { scriptPlayerLimit, type CharacterRegistry, type SetupScript } from '@ticktale/core';
import { publicRoleDescription, roleCategoryNames, type Category } from '@ticktale/content/roles';
import { matchesRoleSearch, type Role } from '../../shared/roles/catalog';

export const SCRIPT_CATEGORIES: readonly Category[] = ['townsfolk', 'outsider', 'minion', 'demon'];
export { roleCategoryNames as CATEGORY_NAMES };

/** 剧本库存的是后端 RoleId；name/text/icon 取自内容目录，与房间里的角色展示一致。 */
export interface WorkshopRole {
  readonly id: string;
  readonly name: string;
  readonly text: string;
  readonly category?: Category;
  readonly icon?: string;
  /** 是否仍在当前构建的注册表里；不在时剧本保留该角色但不可选用。 */
  readonly available: boolean;
}

/** 编辑器提示与可用性判断都基于当前构建的真实插件，不复制规则。 */
export const workshopRegistry: CharacterRegistry = createCharacterRegistry(officialCharacters);

// 剧本库和选本列表会反复渲染，同一份只读剧本只计算一次。
const limits = new WeakMap<SetupScript, number | null>();
export function workshopPlayerLimit(script: SetupScript) {
  if (!limits.has(script)) limits.set(script, scriptPlayerLimit(script, workshopRegistry));
  return limits.get(script) ?? null;
}

export function playerRange(min: number, max: number | null) {
  return max === null ? getCopy().t('暂无可用人数') : getCopy().players(min, max);
}

const isCategory = (team: string | undefined): team is Category => !!team && (SCRIPT_CATEGORIES as readonly string[]).includes(team);
const collator = new Intl.Collator('zh-CN');

export function workshopRole(id: string): WorkshopRole {
  const description = publicRoleDescription(id);
  const team = workshopRegistry.get(id)?.team;
  const category = isCategory(team) ? team : description?.category;
  return {
    id,
    name: description?.name ?? characterName(id) ?? id,
    text: description?.text ?? (workshopRegistry.has(id) ? '' : '当前构建未注册该角色，剧本保留它但无法选用。'),
    ...(category ? { category } : {}),
    ...(description ? { icon: `/char-avatar/${description.id}.webp` } : {}),
    available: workshopRegistry.has(id),
  };
}

export const categoryOrder = (role: WorkshopRole) => (role.category ? SCRIPT_CATEGORIES.indexOf(role.category) : SCRIPT_CATEGORIES.length);

/** 当前构建注册表里的四阵营角色；旅行者与传奇不在剧本范围内。 */
export const WORKSHOP_ROLES: readonly WorkshopRole[] = officialCharacters
  .filter(plugin => isCategory(plugin.team))
  .map(plugin => workshopRole(plugin.id))
  .sort((a, b) => categoryOrder(a) - categoryOrder(b) || collator.compare(a.name, b.name));

export const unavailableRoles = (roleIds: Iterable<string>): WorkshopRole[] =>
  [...new Set(roleIds)].filter(id => !workshopRegistry.has(id)).map(workshopRole);

export const matchesQuery = matchesRoleSearch;

/** RoleIcon 需要完整的目录条目；未知角色退回问号图标。 */
export const iconRole = (role: WorkshopRole): Role | undefined =>
  role.category && role.icon ? { id: role.id, name: role.name, category: role.category, text: role.text, icon: role.icon } : undefined;
