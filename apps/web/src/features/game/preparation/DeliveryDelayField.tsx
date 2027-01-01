import { useCopy } from '../../../shared/i18n';
import { useEffect, useState } from 'react';
import { Field } from '../../../shared/ui/Field';
import type { SendCommand } from '../panels/types';
import type { RoomSnapshot } from '../model';

export function DeliveryDelayField({ value, disabled, send, onDirty }: {
  value: RoomSnapshot['deliveryDelay']; disabled: boolean; send: SendCommand; onDirty(dirty: boolean): void;
}) {
  const { t } = useCopy();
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
      setError('请输入 0 或正整数');
      return;
    }
    if (minSeconds > maxSeconds) {
      setError('最短延迟不能大于最长延迟');
      return;
    }
    setError('');
    send({ type: 'deliveryDelay', minSeconds, maxSeconds });
  };
  return <section className="game-section" aria-label={t('裁决结果随机延迟')}>
    <div className="section-heading">
      <h3>{t('裁决结果随机延迟')}</h3>
      <div className="ai-speech-heading-actions">
        {dirty && <span className="settings-dirty-tag" role="status">{t('未保存')}</span>}
        <button type="button" className={`button button--small ${dirty ? 'button--primary' : 'button--secondary'}`} disabled={disabled || !dirty} onClick={save}>{t('保存')}</button>
      </div>
    </div>
    <div className="time-fields">
      <Field label={t('最短延迟（秒）')}><input type="number" min={0} step={1} aria-label={t('最短延迟（秒）')}
        disabled={disabled} value={minimum} onChange={event => setMinimum(event.target.value)} /></Field>
      <Field label={t('最长延迟（秒）')}><input type="number" min={0} step={1} aria-label={t('最长延迟（秒）')}
        disabled={disabled} value={maximum} onChange={event => setMaximum(event.target.value)} /></Field>
    </div>
    <p className="muted settings-hint">{t('裁定后在该秒数内随机等待再发送，均为 0 则立即发送。')}</p>
    {error && <p role="alert">{error}</p>}
  </section>;
}
