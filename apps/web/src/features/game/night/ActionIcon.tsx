import { Sun } from 'lucide-react';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { roleById } from '../../../shared/roles/catalog';

const EVIL_SETUP_ROLES = new Set(['__recognition', '__minions', '__demon']);

export function ActionIcon({ roleId, size = 56 }: { roleId?: string; size?: number }) {
  if (roleId === '__dawn') {
    return <span className="role-icon role-icon--dawn" style={{ width: size, height: size }}>
      <Sun size={Math.round(size * 0.56)} aria-hidden="true" />
    </span>;
  }
  if (roleId && EVIL_SETUP_ROLES.has(roleId)) {
    return <span className="role-icon role-icon--evil" style={{ width: size, height: size }}>
      <img src="/grimoire/evil.png" alt="" />
    </span>;
  }
  return <RoleIcon role={roleById(roleId)} size={size} />;
}
