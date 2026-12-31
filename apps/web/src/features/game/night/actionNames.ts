import { roomRoleById } from '../../../shared/roles/roomCatalog';
import type { NightAction } from '../model';

export const DIRECT_TARGET_ROLES = ['Monk', 'Butler', 'Poisoner'];
export function nightActionName(action: Pick<NightAction, 'roleId' | 'setup' | 'information' | 'decision' | 'phaseKey'>) {
  if (action.information?.recognition?.demonOnly) return action.information.sourceLabel ?? '恶魔信息';
  const reference = action.decision?.reference;
  if (action.information?.messageType === 'teamRecognition' && action.information.sourceRoleId === 'Legion'
    || reference && typeof reference === 'object' && 'groupRole' in reference && reference.groupRole === 'legion') return '军团互认';
  if (action.setup === 'redHerring') return '占卜师 · 设置干扰项';
  if (action.roleId === '__recognition') return '邪恶互认';
  if (action.roleId === '__minions') return '爪牙认识恶魔';
  if (action.roleId === '__demon') return '恶魔认识爪牙';
  if (action.roleId === '__bluffs') return '向恶魔发放伪装';
  return roomRoleById(action.roleId)?.name ?? (action.phaseKey?.startsWith('D') ? '白天行动' : '夜晚行动');
}
