import { useCopy } from '../../shared/i18n';

export function ClockHeading({ className }: { className?: string }) {
  const { lobby } = useCopy();
  return <h1 className={className ? `clock-heading ${className}` : 'clock-heading'}>
    <span className="clock-heading__lead">{lobby.lead}</span><br />
    <span className="clock-heading__end">{lobby.end}</span>
  </h1>;
}
