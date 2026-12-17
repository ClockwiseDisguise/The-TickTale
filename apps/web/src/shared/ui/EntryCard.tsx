import { ArrowRight, type LucideIcon } from 'lucide-react';

export function EntryEmblem({ icon: Icon }: { icon: LucideIcon }) {
  return <div className="identity-card__art" aria-hidden="true">
    <Icon size={83} strokeWidth={.85} /><span className="identity-orbit" />
  </div>;
}

export function EntryCard({ variant, icon, title, description, details, action, onClick }: {
  variant: 'storyteller' | 'player';
  icon: LucideIcon;
  title: string;
  description: string;
  details: string[];
  action: string;
  onClick(): void;
}) {
  return <button type="button" aria-label={title} className={`identity-card identity-card--${variant}`} onClick={onClick}>
    <EntryEmblem icon={icon} />
    <h2>{title}</h2>
    <p>{description}</p>
    <ul>{details.map(detail => <li key={detail}>{detail}</li>)}</ul>
    <span className="identity-card__action">{action}<ArrowRight size={20} /></span>
  </button>;
}
