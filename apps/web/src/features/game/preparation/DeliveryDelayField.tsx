import { useEffect, useState } from 'react';
import { Field } from '../../../shared/ui/Field';
import type { SendCommand } from '../panels/types';
import type { RoomSnapshot } from '../model';

export function DeliveryDelayField({ value, disabled, send, onDirty }: {
  value: RoomSnapshot['deliveryDelay']; disabled: boolean; send: SendCommand; onDirty(dirty: boolean): void;
}) {
  const [minimum, setMinimum] = useState(String(value.minSeconds));
  const [maximum, setMaximum] = useState(String(value.maxSeconds));
  const [error, setError] = useState('');
  useEffect(() => {
    setMinimum(String(value.minSeconds));
    setMaximum(String(value.maxSeconds));
    setError('');
  }, [value.minSeconds, value.maxSeconds]);
  const dirty = minimum !== String(value.minSeconds) || maximum !== String(value.maxSeconds);
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  const save = () => {
    const minSeconds = Number(minimum);
    const maxSeconds = Number(maximum);
    if (![minimum, maximum].every(text => /^\d+$/.test(text))
      || ![minSeconds, maxSeconds].every(value => Number.isSafeInteger(value * 1000))) {
      setError('请输入可用的非负整数秒数');
      return;
    }
    if (minSeconds > maxSeconds) {
      setError('最短延迟不能大于最长延迟');
      return;
    }
    setError('');
    send({ type: 'deliveryDelay', minSeconds, maxSeconds });
  };
  return <section className="game-section game-stack" aria-label="裁决结果随机延迟">
    <h3>裁决结果随机延迟</h3>
    <div className="time-fields">
      <Field label="最短延迟（秒）"><input type="number" min={0} step={1} aria-label="最短延迟（秒）"
        disabled={disabled} value={minimum} onChange={event => { setMinimum(event.target.value); setError(''); }} /></Field>
      <Field label="最长延迟（秒）"><input type="number" min={0} step={1} aria-label="最长延迟（秒）"
        disabled={disabled} value={maximum} onChange={event => { setMaximum(event.target.value); setError(''); }} /></Field>
    </div>
    <p className="muted">合法结果确认后，在此范围内随机等待再发送。两项均为 0 时立即发送。</p>
    {error && <p role="alert">{error}</p>}
    <button type="button" className="button button--secondary" disabled={disabled || !dirty} onClick={save}>保存随机延迟</button>
    {dirty && <p role="status">保存随机延迟后可开始对局。</p>}
  </section>;
}
