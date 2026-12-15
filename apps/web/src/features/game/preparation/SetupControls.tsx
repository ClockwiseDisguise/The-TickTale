import { CompactGroup, CompactMenu } from '../../../shared/ui/CompactControls';
import { compactViewportQuery, useViewportMatch } from '../../../shared/useViewportMatch';
import { speechPresets } from './AiSpeechField';
import { useEffect, useState, type ReactNode } from 'react';
import { TIME_FIELDS, type CustomScriptDto, type ScriptDto } from '@ticktale/protocol';
import { AlertTriangle, BookOpen, Bot, Check, ChevronRight, Minus, Plus, RefreshCw } from 'lucide-react';
import { CUSTOM_SCRIPT_ICON, SCRIPTS, scriptById } from '../../../shared/roles/catalog';
import { Modal } from '../../../shared/ui/Modal';
import { Field } from '../../../shared/ui/Field';
import { scriptsApi } from '../../scripts/transport';
import { notify } from '../../../shared/ui/useToast';
import type { RoomSnapshot } from '../model';
import type { SendCommand } from '../panels/types';
import './setup-controls.css';

export type StorytellerSwitchProps = {
  canTakeStoryteller?: boolean;
  canUseAiStoryteller?: boolean;
  onTakeStoryteller?(): void;
  onUseAiStoryteller?(): void;
};

export function getSeatBounds(snapshot: RoomSnapshot) {
  const seatMin = snapshot.script?.minPlayers ?? 5;
  const seatMax = snapshot.script?.maxPlayers ?? 15;
  const aiIds = new Set(snapshot.roomMembers.filter(member => member.aiControlled).map(member => member.id));
  const humanSeats = snapshot.seats.flatMap(seat => seat.playerId && !aiIds.has(seat.playerId) ? [seat.number] : []);
  return { min: Math.max(seatMin, ...humanSeats), max: seatMax };
}

export function StorytellerModeSection({ snapshot, disabled, send, canTakeStoryteller = false, canUseAiStoryteller = false, onTakeStoryteller, onUseAiStoryteller }: StorytellerSwitchProps & {
  snapshot: RoomSnapshot;
  disabled: boolean;
  send: SendCommand;
}) {
  const compact = useViewportMatch(compactViewportQuery);
  const isAi = snapshot.storytellerKind === 'ai';
  const failed = isAi && snapshot.storytellerControl?.status === 'failed';
  const locked = snapshot.phase !== 'setup' || !!snapshot.rolesDealt;
  const showSwitch = !locked && ((canTakeStoryteller && !!onTakeStoryteller) || (canUseAiStoryteller && !!onUseAiStoryteller));
  if (!isAi && !showSwitch) return null;

  return <section className="game-section storyteller-mode" aria-label="主持方式">
    <div className="section-heading">
      <h3>主持方式</h3>
      <span className={`pill${failed ? ' pill--warning' : ''}`}>
        {failed ? <AlertTriangle size={13} aria-hidden="true" /> : isAi ? <Bot size={13} aria-hidden="true" /> : <BookOpen size={13} aria-hidden="true" />}
        {failed ? 'AI 主持暂停' : isAi ? 'AI 说书人' : '真人说书人'}
      </span>
    </div>
    {failed && <div className="game-callout game-callout--warning storyteller-mode__alert" role="status">
      <p>模型处理失败，原行动仍保留。</p>
      {snapshot.isRoomHost && <button type="button" className="button button--secondary" disabled={disabled} onClick={() => send({ type: 'retryStoryteller' })}>
        <RefreshCw size={14} aria-hidden="true" />重试 AI 主持
      </button>}
    </div>}
    <div className="storyteller-mode__bar">
      <p className="muted">
        {isAi
          ? 'AI 将主持本局并在开局时随机分发角色，不占玩家座位。'
          : '准备阶段可由真人主持并手动预设角色，或一键交由 AI 说书人主持。'}
      </p>
      {showSwitch && <div className="button-row">
        {canTakeStoryteller && onTakeStoryteller && <button type="button" className={compact ? 'text-button setup-tool' : 'button button--secondary'} disabled={disabled} onClick={onTakeStoryteller}>由我主持</button>}
        {canUseAiStoryteller && onUseAiStoryteller && <button type="button" className={compact ? 'text-button setup-tool' : 'button button--secondary'} disabled={disabled} onClick={onUseAiStoryteller}>交给 AI 说书人</button>}
      </div>}
    </div>
  </section>;
}

/** 剧本库按账号读取；只有还能换剧本时（含 AI 主持下的房主）才需要，本局锁定后不再请求。面板重新挂载会重试。 */
function useLibraryScripts(enabled: boolean) {
  const [scripts, setScripts] = useState<CustomScriptDto[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    setError('');
    scriptsApi.list()
      .then(items => { if (alive) setScripts(items); })
      .catch(failure => { if (alive) setError(failure instanceof Error ? failure.message : '剧本库读取失败'); });
    return () => { alive = false; };
  }, [enabled]);
  return { scripts, error };
}

export function ScriptSelectorSection({ snapshot, mode, locked, disabled, onSelect }: {
  snapshot: RoomSnapshot;
  mode: 'storyteller' | 'ai';
  locked: boolean;
  disabled: boolean;
  onSelect(script: ScriptDto): void;
}) {
  const compact = useViewportMatch(compactViewportQuery);
  const canChoose = !locked && (mode !== 'ai' || snapshot.isRoomHost === true);
  const { scripts: library, error } = useLibraryScripts(canChoose);
  const selectedScriptId = snapshot.script ? scriptById(snapshot.script.id)?.id ?? snapshot.script.id : undefined;
  const badge = locked ? '本局已锁定' : mode === 'ai' && !snapshot.isRoomHost ? '仅房主可调整' : undefined;
  const choice = (key: string, name: string, icon: string, unavailable: string, script: ScriptDto) => {
    const selected = selectedScriptId === key;
    return <button key={key} type="button" className={`script-choice ${selected ? 'is-selected' : ''}`}
      aria-pressed={selected}
      disabled={locked || disabled}
      aria-disabled={unavailable ? true : undefined}
      onClick={() => unavailable ? notify(unavailable, 'info') : onSelect(script)}>
      <img src={icon} alt="" />
      <strong>{name}</strong>
      {selected && <Check size={16} className="script-choice__check" aria-hidden="true" />}
    </button>;
  };
  const choices = <>
    <div className="script-choices">
      {SCRIPTS.map(script => {
        const roles = snapshot.roles.filter(role => role.enabled && script.roles.includes(role.icon)).map(role => role.id);
        const unavailable = mode === 'ai'
          ? script.roles.every(role => snapshot.network.enabledRoleIds.includes(role)) ? '' : `《${script.name}》包含已禁用的角色，无法选择。`
          : roles.length > 0 ? '' : `《${script.name}》的角色全部被禁用，无法选择。`;
        return choice(script.id, script.name, script.icon, unavailable, { id: script.id, name: script.name, roles, minPlayers: script.minPlayers, maxPlayers: script.maxPlayers });
      })}
      {library?.map(script => choice(script.id, script.name, CUSTOM_SCRIPT_ICON,
        script.roles.every(id => snapshot.roles.some(role => role.id === id && role.enabled)) ? '' : `《${script.name}》包含当前版本未注册或已禁用的角色，无法选择。`,
        { id: script.id, name: script.name, roles: [...script.roles], minPlayers: script.minPlayers, maxPlayers: script.maxPlayers }))}
    </div>
    {canChoose && !library && !error && <p className="muted">正在读取剧本库…</p>}
    {canChoose && error && <p className="muted">剧本库读取失败：{error}</p>}
    {canChoose && library?.length === 0 && <p className="muted">剧本库暂无剧本，可在剧本工坊新建或按 id 导入。</p>}
  </>;
  if (compact) {
    const current = <>剧本<strong>{snapshot.script?.name ?? '选择剧本'}</strong></>;
    if (!canChoose) return <div className="setup-script-summary">{current}<span className="muted">{badge}</span></div>;
    return <CompactMenu title="选择剧本" trigger={<>{current}<ChevronRight size={16} /></>} disabled={disabled} className="setup-script-summary">
      {choices}
    </CompactMenu>;
  }
  return <section className="game-section">
    <div className="section-heading">
      <h3>选择剧本</h3>
      {badge && <span className="pill">{badge}</span>}
    </div>
    {choices}
  </section>;
}

export function ExtraSettings({ snapshot, dirty, children }: { snapshot: RoomSnapshot; dirty: boolean; children: ReactNode }) {
  const { minSeconds, maxSeconds } = snapshot.deliveryDelay;
  const delay = maxSeconds ? `延迟 ${minSeconds}–${maxSeconds} 秒` : '无延迟';
  return <CompactGroup title="更多设置" summary={dirty ? <span className="settings-dirty-tag">未保存</span>
    : `${delay} · ${speechPresets[snapshot.aiSpeech.preset]}节奏`}>{children}</CompactGroup>;
}

export function TimeConfigSection({ snapshot, disabled, send, statusText, isFieldDisabled }: {
  snapshot: RoomSnapshot;
  disabled: boolean;
  send: SendCommand;
  statusText: string;
  isFieldDisabled(key: typeof TIME_FIELDS[number]['key']): boolean;
}) {
  const compact = useViewportMatch(compactViewportQuery);
  const [open, setOpen] = useState(false);
  const fields = TIME_FIELDS.map(field => (
    <TimeField key={field.key} field={field} value={snapshot.times[field.key]} disabled={disabled || isFieldDisabled(field.key)} send={send} />
  ));
  if (compact) return <>
    <button className="compact-link setup-time-trigger" type="button" aria-haspopup="dialog" aria-expanded={open}
      aria-label="时间配置" onClick={() => setOpen(true)}>
      时间配置<span>公聊 {snapshot.times.chat} 秒</span><ChevronRight size={16} />
    </button>
    {open && <Modal title="时间配置" onClose={() => setOpen(false)}>
      <div className="setup-time-dialog">
        <p className="muted">{statusText}</p>
        {fields}
      </div>
    </Modal>}
  </>;
  return <section className="game-section setup-time">
    <div className="section-heading">
      <h3>时间配置</h3>
      <span className="muted">{statusText}</span>
    </div>
    <div className="time-fields time-fields--phases">{fields}</div>
  </section>;
}

function TimeField({ field, value, disabled, send }: { field: typeof TIME_FIELDS[number]; value: number; disabled: boolean; send: SendCommand }) {
  const compact = useViewportMatch(compactViewportQuery);
  const [draft, setDraft] = useState(String(value));
  const [error, setError] = useState('');
  useEffect(() => { setDraft(String(value)); setError(''); }, [value]);
  const commit = () => {
    if (disabled) return;
    const next = Number(draft);
    if (!Number.isInteger(next) || next < field.min || next > field.max) { setError(`请输入 ${field.min}–${field.max} 之间的整数`); return; }
    setError('');
    if (next !== value) send({ type: 'time', key: field.key, value: next });
    setDraft(String(value));
  };
  if (compact) {
    const step = field.key === 'chat' ? 30 : field.key === 'vote' ? 1 : 5;
    const current = draft && Number.isInteger(Number(draft)) ? Number(draft) : value;
    const adjust = (by: number) => {
      setError('');
      setDraft(String(value));
      const next = Math.max(field.min, Math.min(field.max, current + by));
      if (next !== value) send({ type: 'time', key: field.key, value: next });
    };
    // Keep focus while stepping so blur doesn't send the draft before the adjusted value.
    return <div className="setup-number">
      <span>{field.label}</span>
      <button type="button" className="icon-button" aria-label={`减少${field.label}`} disabled={disabled || current <= field.min}
        onPointerDown={event => event.preventDefault()} onClick={() => adjust(-step)}><Minus size={16} /></button>
      <input type="number" inputMode="numeric" aria-label={field.label} min={field.min} max={field.max} disabled={disabled}
        value={draft} onChange={event => setDraft(event.target.value)} onBlur={commit}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} />
      <small>秒</small>
      <button type="button" className="icon-button" aria-label={`增加${field.label}`} disabled={disabled || current >= field.max}
        onPointerDown={event => event.preventDefault()} onClick={() => adjust(step)}><Plus size={16} /></button>
      {error && <span className="field__error" role="alert">{error}</span>}
    </div>;
  }
  return <Field label={field.label} error={error} hint={`${field.min}–${field.max} 秒`}>
    <input aria-label={field.label} type="number" min={field.min} max={field.max} step={1} value={draft} disabled={disabled}
      onChange={event => setDraft(event.target.value)} onBlur={commit}
      onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} />
  </Field>;
}

/** 人数编辑保留在本地，只有确认或回车才提交。 */
export function SeatCountField({ count, min, max, disabled, send, onDirty }: { onDirty(dirty: boolean): void; count: number; min: number; max: number; disabled: boolean; send: SendCommand }) {
  const compact = useViewportMatch(compactViewportQuery);
  const [draft, setDraft] = useState(String(count));
  useEffect(() => setDraft(String(count)), [count]);
  const next = Number(draft);
  const pending = compact && next !== count;
  useEffect(() => {
    onDirty(pending);
    return () => onDirty(false);
  }, [pending, onDirty]);
  const canCommit = !disabled && Number.isInteger(next) && next !== count && next >= min && next <= max;
  const commit = () => {
    if (canCommit) send({ type: 'setSeatCount', value: next });
  };
  if (compact) {
    return <div className="setup-seat-editor">
      <label>座位人数
        <input type="number" inputMode="numeric" min={min} max={max} value={draft} disabled={disabled}
          onChange={event => setDraft(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); commit(); } }} />
      </label>
      {pending && <>
        <button type="button" className="text-button" onClick={() => setDraft(String(count))}>取消</button>
        <button type="button" className="text-button" aria-label="确认座位人数" disabled={!canCommit} onClick={commit}>确认</button>
        {!canCommit && !disabled && <span role="alert" className="field__error">可设 {min}–{max} 座</span>}
      </>}
    </div>;
  }
  return <div className="seat-count-control">
    <label className="field seat-count-field">
      <span>座位人数</span>
      <input type="number" inputMode="numeric" min={min} max={max} step={1} value={draft} disabled={disabled}
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); commit(); } }} />
    </label>
    <button type="button" className="button button--secondary" aria-label="确认座位人数" disabled={!canCommit} onClick={commit}>确认</button>
  </div>;
}
