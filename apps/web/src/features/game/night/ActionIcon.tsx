import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { roleById, type Role } from '../../../shared/roles/catalog';

const evilActions = new Set(['__recognition', '__minions', '__demon', '__bluffs']);
const evilRole: Role = { id: '__evil', name: '邪恶', category: 'demon', text: '', icon: '/grimoire/evil.png' };

export function ActionIcon({ roleId, size = 56 }: { roleId?: string; size?: number }) {
  return <RoleIcon role={evilActions.has(roleId ?? '') ? evilRole : roleById(roleId)} size={size} />;
}
