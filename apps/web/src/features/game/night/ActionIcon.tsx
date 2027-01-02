import { Moon, Sun } from 'lucide-react';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { roomRoleById } from '../../../shared/roles/roomCatalog';

const EVIL_SETUP_ROLES = new Set(['__recognition', '__minions', '__demon']);

export function AlignmentIcon({ alignment, size = 56 }: { alignment: 'good' | 'evil'; size?: number }) {
  return <span className={`role-icon role-icon--${alignment}`} style={{ width: size, height: size }}>
    <img src={`/grimoire/${alignment}.png`} alt="" />
  </span>;
}

export function ActionIcon({ roleId, size = 56 }: { roleId?: string; size?: number }) {
  if(roleId==='__opening')return <span className="role-icon" style={{width:size,height:size}}><Moon size={Math.round(size*.55)} aria-hidden="true"/></span>;
  if (roleId === '__dawn') {
    return <span className="role-icon role-icon--dawn" style={{ width: size, height: size }}>
      <Sun size={Math.round(size * 0.56)} aria-hidden="true" />
    </span>;
  }
  if (roleId === '__alignment_good') return <AlignmentIcon alignment="good" size={size} />;
  if (roleId === '__alignment_evil' || (roleId && EVIL_SETUP_ROLES.has(roleId))) return <AlignmentIcon alignment="evil" size={size} />;
  return <RoleIcon role={roomRoleById(roleId)} size={size} />;
}
