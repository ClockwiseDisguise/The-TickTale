import { useCallback, useEffect, useState } from 'react';
import { TIME_FIELDS } from '@ticktale/protocol';
import { Disclosure } from '../../../shared/ui/Disclosure';
import { Field } from '../../../shared/ui/Field';
import type { RoomSnapshot } from '../model';
import type { SendCommand } from '../panels/types';
import { DeliveryDelayField } from './DeliveryDelayField';

type TimeOption = typeof TIME_FIELDS[number];
type TimeKey = TimeOption['key'];

export function TimeSettings({ snapshot, send, disabled, delayDisabled, delayDirty, onDelayDirty, hint }: {
  snapshot: RoomSnapshot; send: SendCommand; disabled(key: TimeKey): boolean;
  delayDisabled: boolean; delayDirty: boolean; onDelayDirty(dirty: boolean): void; hint?: string;
}) {
  const [errors, setErrors] = useState<Partial<Record<TimeKey, string>>>({});
  const setError = useCallback((key: TimeKey, error: string) => {
    setErrors(current => (current[key] ?? '') === error ? current : { ...current, [key]: error });
  }, []);
  const { times } = snapshot;
  return <Disclosure title="时间与播报延迟" className="game-section time-settings" defaultOpen={false}
    subtitle={`夜${times.night}s · 聊${times.chat}s · 投${times.vote}s`} keepOpen={delayDirty || Object.values(errors).some(Boolean)}>
    {hint && <p className="muted">{hint}</p>}
    <div className="time-fields">{TIME_FIELDS.map(field => <TimeField key={field.key} field={field}
      value={times[field.key]} disabled={disabled(field.key)} send={send} error={errors[field.key]} setError={setError} />)}</div>
    <DeliveryDelayField value={snapshot.deliveryDelay} disabled={delayDisabled} send={send} onDirty={onDelayDirty} />
  </Disclosure>;
}

function TimeField({ field, value, disabled, send, error, setError }: {
  field: TimeOption; value: number; disabled: boolean; send: SendCommand;
  error?: string; setError(key: TimeKey, error: string): void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => {
    setDraft(String(value));
    setError(field.key, '');
  }, [value, field.key, setError]);
  const commit = () => {
    if (disabled) return;
    const next = Number(draft);
    if (!Number.isInteger(next) || next < field.min || next > field.max) {
      setError(field.key, `请输入 ${field.min}–${field.max} 之间的整数`);
      return;
    }
    setError(field.key, '');
    if (next !== value) send({ type: 'time', key: field.key, value: next });
    setDraft(String(value));
  };
  return <Field label={field.label} error={error} hint={`${field.min}–${field.max} 秒`}>
    <input aria-label={field.label} type="number" min={field.min} max={field.max} step={1} value={draft}
      disabled={disabled} onChange={event => setDraft(event.target.value)} onBlur={commit}
      onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} />
  </Field>;
}
