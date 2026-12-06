import { roleById } from '../../../shared/roles/catalog';
import type { NightAction } from '../model';

export const DIRECT_TARGET_ROLES = ['Monk', 'Butler', 'Poisoner'];
export function nightActionName(action: Pick<NightAction, 'roleId' | 'setup'>) {
  if (action.setup === 'redHerring') return '占卜师 · 设置干扰项';
  if (action.roleId === '__recognition') return '邪恶互认';
  if (action.roleId === '__minions') return '爪牙认识恶魔';
  if (action.roleId === '__demon') return '恶魔认识爪牙';
  if (action.roleId === '__bluffs') return '向恶魔发放伪装';
  return roleById(action.roleId)?.name ?? '夜晚行动';
}
