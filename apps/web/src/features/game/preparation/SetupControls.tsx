import { useEffect, useState } from 'react';
import { TIME_FIELDS, type CustomScriptDto, type ScriptDto } from '@ticktale/protocol';
import { AlertTriangle, BookOpen, Bot, Check, RefreshCw } from 'lucide-react';
import { CUSTOM_SCRIPT_ICON, SCRIPTS, scriptById } from '../../../shared/roles/catalog';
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
        {canTakeStoryteller && onTakeStoryteller && <button type="button" className="button button--secondary" disabled={disabled} onClick={onTakeStoryteller}>由我主持</button>}
        {canUseAiStoryteller && onUseAiStoryteller && <button type="button" className="button button--secondary" disabled={disabled} onClick={onUseAiStoryteller}>交给 AI 说书人</button>}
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
  return <section className="game-section">
    <div className="section-heading">
      <h3>选择剧本</h3>
      {badge && <span className="pill">{badge}</span>}
    </div>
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
  </section>;
}

export function TimeConfigSection({ snapshot, disabled, send, statusText, isFieldDisabled }: {
  snapshot: RoomSnapshot;
  disabled: boolean;
  send: SendCommand;
  statusText: string;
  isFieldDisabled(key: typeof TIME_FIELDS[number]['key']): boolean;
}) {
  return <section className="game-section">
    <div className="section-heading">
      <h3>时间配置</h3>
      <span className="muted">{statusText}</span>
    </div>
    <div className="time-fields time-fields--phases">
      {TIME_FIELDS.map(field => (
        <TimeField key={field.key} field={field} value={snapshot.times[field.key]} disabled={disabled || isFieldDisabled(field.key)} send={send} />
      ))}
    </div>
  </section>;
}

function TimeField({ field, value, disabled, send }: { field: typeof TIME_FIELDS[number]; value: number; disabled: boolean; send: SendCommand }) {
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
  return <Field label={field.label} error={error} hint={`${field.min}–${field.max} 秒`}>
    <input aria-label={field.label} type="number" min={field.min} max={field.max} step={1} value={draft} disabled={disabled}
      onChange={event => setDraft(event.target.value)} onBlur={commit}
      onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} />
  </Field>;
}

/** 人数编辑保留在本地，只有确认或回车才提交。 */
export function SeatCountField({ count, min, max, disabled, send }: { count: number; min: number; max: number; disabled: boolean; send: SendCommand }) {
  const [draft, setDraft] = useState(String(count));
  useEffect(() => setDraft(String(count)), [count]);
  const next = Number(draft);
  const canCommit = !disabled && Number.isInteger(next) && next !== count && next >= min && next <= max;
  const commit = () => {
    if (canCommit) send({ type: 'setSeatCount', value: next });
  };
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
