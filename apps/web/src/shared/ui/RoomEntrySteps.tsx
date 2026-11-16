import { Check } from 'lucide-react';

type EntryStep = 'entry' | 'room' | 'storyteller' | 'ready';

export function RoomEntrySteps({ flow, current }: { flow: 'create' | 'join'; current: EntryStep }) {
  const steps: { id: EntryStep; label: string }[] = [
    { id: 'entry', label: '选择进入方式' },
    { id: 'room', label: flow === 'create' ? '创建房间' : '加入房间' },
    ...(flow === 'create' ? [{ id: 'storyteller' as const, label: '选择说书人' }] : []),
    { id: 'ready', label: '准备开始' },
  ];
  const active = steps.findIndex(step => step.id === current);
  return <ol className="entry-steps" aria-label={flow === 'create' ? '建房进度' : '加入进度'}>
    {steps.map((step, index) => <li key={step.id} className={index < active ? 'is-complete' : index === active ? 'is-current' : undefined} aria-current={index === active ? 'step' : undefined}>
      <span className="entry-steps__marker" aria-hidden="true">{index < active ? <Check size={14} /> : index + 1}</span>
      <span className="entry-steps__label">{step.label}</span>
    </li>)}
  </ol>;
}
