import { useState } from 'react';
import { CircleHelp } from 'lucide-react';
import type { Role } from './catalog';

export function RoleIcon({ role, size = 48 }: { role?: Role; size?: number }) {
  const [failed, setFailed] = useState('');
  return <span className={`role-icon role-icon--${role?.category ?? 'unknown'}`} style={{ width: size, height: size }}>
    {role && failed !== role.id
      ? <img src={role.icon} alt="" onError={() => setFailed(role.id)} />
      : <span aria-hidden="true">{role?.name.slice(0, 1) ?? <CircleHelp size={size / 2} />}</span>}
  </span>;
}
