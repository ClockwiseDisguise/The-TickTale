import { useEffect, useId, useState } from 'react';
import type { AiSpeechConfigDto } from '@ticktale/protocol';
import { Disclosure } from '../../../shared/ui/Disclosure';
import { Field } from '../../../shared/ui/Field';
import type { SendCommand } from '../panels/types';
import './ai-speech-field.css';

export const speechPresets = { brisk: '紧凑', balanced: '标准', relaxed: '舒缓' } as const;
const gaps = { publicGap: '公聊间隔', ambientGap: '冷场接话间隔' } as const;
const presetKeys = ['brisk', 'balanced', 'relaxed'] as const;
const gapKeys = ['publicGap', 'ambientGap'] as const;
const minGapSeconds = 0.5;
const maxGapSeconds = 30;
const emptyGap = { min: '', max: '' };
const decimalSeconds = /^-?(?:\d+|\d*[.,]\d+)(?:[eE][+-]?\d+)?$/;

type Gap = NonNullable<AiSpeechConfigDto['publicGap']>;
type GapInput = { min: string; max: string };
type SpeechDraft = { preset: AiSpeechConfigDto['preset']; publicGap: GapInput; ambientGap: GapInput };
type EditorProps = { value: AiSpeechConfigDto; disabled: boolean; send: SendCommand; onDirty?: (dirty: boolean) => void };

function toGapInput(gap?: Gap): GapInput {
  return gap ? { min: String(gap.minSeconds), max: String(gap.maxSeconds) } : emptyGap;
}

function parseSeconds(text: string): number {
  return decimalSeconds.test(text) ? Number(text.replace(',', '.')) : Number.NaN;
}

function toGap(input: GapInput): Gap | undefined {
  return input.min || input.max ? { minSeconds: parseSeconds(input.min), maxSeconds: parseSeconds(input.max) } : undefined;
}

function gapError(input: GapInput): string | undefined {
  const gap = toGap(input);
  if (!gap) return;
  if (![gap.minSeconds, gap.maxSeconds].every(value => Number.isFinite(value) && value >= minGapSeconds && value <= maxGapSeconds)) {
    return '请输入 0.5–30 秒之间的最小值和最大值。';
  }
  if (gap.minSeconds > gap.maxSeconds) return '最小值不能大于最大值。';
}

function sameGap(input: GapInput, saved?: Gap): boolean {
  const gap = toGap(input);
  return gap?.minSeconds === saved?.minSeconds && gap?.maxSeconds === saved?.maxSeconds;
}

export function AiSpeechField({ editable, ...props }: EditorProps & { editable: boolean }) {
  const titleId = useId();
  return <section className="game-section ai-speech-field" aria-labelledby={titleId}>
    <AiSpeechEditor {...props} disabled={props.disabled || !editable} showSave={editable} titleId={titleId} />
  </section>;
}

function AiSpeechEditor({ value, disabled, send, onDirty, titleId, showSave = true }: EditorProps & { titleId: string; showSave?: boolean }) {
  const base: SpeechDraft = { preset: value.preset, publicGap: toGapInput(value.publicGap), ambientGap: toGapInput(value.ambientGap) };
  // Polls can copy the saved value without changing it. Keep the draft through those updates.
  const revision = JSON.stringify(base);
  const [state, setState] = useState({ revision, draft: base, invalidAttempts: 0 });
  if (state.revision !== revision) setState({ revision, draft: base, invalidAttempts: 0 });
  const { draft, invalidAttempts } = state;
  const dirty = draft.preset !== value.preset || gapKeys.some(key => !sameGap(draft[key], value[key]));
  useEffect(() => onDirty?.(dirty), [dirty, onDirty]);
  useEffect(() => () => onDirty?.(false), [onDirty]);

  function updateDraft(patch: Partial<SpeechDraft>) {
    setState(current => ({ ...current, draft: { ...current.draft, ...patch } }));
  }

  function save() {
    if (gapKeys.some(key => gapError(draft[key]))) {
      setState(current => ({ ...current, invalidAttempts: current.invalidAttempts + 1 }));
      return;
    }
    const publicGap = toGap(draft.publicGap);
    const ambientGap = toGap(draft.ambientGap);
    send({ type: 'aiSpeech', aiSpeech: { preset: draft.preset, ...(publicGap && { publicGap }), ...(ambientGap && { ambientGap }) } });
  }

  return <>
    <div className="section-heading">
      <h3 id={titleId}>AI 发言节奏</h3>
      {showSave && <div className="ai-speech-heading-actions">
        {dirty && <span className="settings-dirty-tag" role="status">未保存</span>}
        <button type="button" className={`button button--small ${dirty ? 'button--primary' : 'button--secondary'}`} disabled={disabled || !dirty} onClick={save}>保存</button>
      </div>}
    </div>
    <div className="ai-speech-presets" role="radiogroup" aria-labelledby={titleId}>
      <span className="ai-speech-presets__thumb" aria-hidden="true" style={{ transform: `translateX(${Math.max(0, presetKeys.indexOf(draft.preset)) * 100}%)` }} />
      {presetKeys.map(preset => <label key={preset} className="button button--small ai-speech-presets__option">
        <input className="sr-only" type="radio" name={titleId} checked={draft.preset === preset} disabled={disabled}
          onChange={() => updateDraft({ preset })} />
        {speechPresets[preset]}
      </label>)}
    </div>
    <Disclosure title="高级设置" headingLevel={4} className="ai-speech-disclosure" revealKey={invalidAttempts ? String(invalidAttempts) : undefined}>
      <div className="ai-speech-advanced">
        <p className="muted settings-hint">留空使用档位默认值，范围 0.5–30 秒。</p>
        {gapKeys.map(key => <SpeechGapField key={key} label={gaps[key]} value={draft[key]} disabled={disabled}
          error={invalidAttempts ? gapError(draft[key]) : undefined} onChange={gap => updateDraft({ [key]: gap })} />)}
      </div>
    </Disclosure>
  </>;
}

function SpeechGapField({ label, value, disabled, error, onChange }: {
  label: string; value: GapInput; disabled: boolean; error?: string; onChange(input: GapInput): void;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  return <div className="ai-speech-gap" role="group" aria-labelledby={id}>
    <div className="section-heading">
      <h5 id={id}>{label}</h5>
      <button type="button" className="text-button" aria-label={`恢复${label}默认值`} disabled={disabled || (!value.min && !value.max)}
        onClick={() => onChange(emptyGap)}>恢复默认</button>
    </div>
    <div className="time-fields">
      {(['min', 'max'] as const).map(key => {
        const bound = key === 'min' ? '最小值（秒）' : '最大值（秒）';
        return <Field key={key} label={bound}>
          <input type="text" inputMode="decimal" placeholder="档位默认"
            value={value[key]} disabled={disabled} aria-label={`${label}${bound}`} aria-invalid={!!error}
            aria-describedby={error ? errorId : undefined} onChange={event => onChange({ ...value, [key]: event.target.value })} />
        </Field>;
      })}
    </div>
    {error && <p className="form-error" id={errorId} role="alert">{error}</p>}
  </div>;
}
