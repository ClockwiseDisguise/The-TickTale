import type { ReactNode } from 'react';
import { CompactMenu } from '../../shared/ui/CompactControls';
import { compactViewportQuery, useViewportMatch } from '../../shared/useViewportMatch';

export function AdminResource({ name, status, image, details, children }: {
  name: string; status: string; image: ReactNode; details: ReactNode; children: ReactNode;
}) {
  const compact = useViewportMatch(compactViewportQuery);
  const heading = <strong>{name}<span className="admin-status">{status}</span></strong>;
  if (compact) return <li><CompactMenu title={name} trigger={<>{image}{heading}</>} className="resource-tile">
    <div className="admin-row-main">{details}</div>{children}
  </CompactMenu></li>;
  return <li>{image}<div className="admin-row-main">{heading}{details}</div>
    <div className="admin-row-actions">{children}</div>
  </li>;
}
