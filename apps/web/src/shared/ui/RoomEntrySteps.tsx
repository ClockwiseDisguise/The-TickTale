import { useCopy } from '../i18n';
import { Check } from 'lucide-react';

type EntryStep = 'entry' | 'room' | 'ready';

export function RoomEntrySteps({ flow, current }: { flow: 'create' | 'join'; current: EntryStep }) {
  const { common, room } = useCopy();
  const steps: { id: EntryStep; label: string }[] = [
    { id: 'entry', label: room.stepEntry },
    { id: 'room', label: flow === 'create' ? common.create : common.join },
    { id: 'ready', label: room.stepReady },
  ];
  const active = steps.findIndex(step => step.id === current);
  return <ol className="entry-steps" aria-label={flow === 'create' ? room.createSteps : room.joinSteps}>
    {steps.map((step, index) => <li key={step.id} className={index < active ? 'is-complete' : index === active ? 'is-current' : undefined} aria-current={index === active ? 'step' : undefined}>
      <span className="entry-steps__marker" aria-hidden="true">{index < active ? <Check size={14} /> : index + 1}</span>
      <span className="entry-steps__label">{step.label}</span>
    </li>)}
  </ol>;
}
