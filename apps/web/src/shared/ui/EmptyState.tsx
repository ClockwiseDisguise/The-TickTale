import type { ReactNode } from 'react';

export function EmptyState({ title, description, icon }: { title: string; description?: string; icon?: ReactNode }) {
  return <div className="empty-state">
    {icon && <div className="empty-state__icon" aria-hidden="true">{icon}</div>}
    <h3>{title}</h3>{description && <p>{description}</p>}
  </div>;
}
