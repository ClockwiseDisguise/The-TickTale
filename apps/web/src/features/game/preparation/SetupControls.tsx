import { useCopy, getCopy } from '../../../shared/i18n';
import { CompactGroup } from '../../../shared/ui/CompactControls';
import { regularSeats } from '../table-extras/table';
import { compactViewportQuery, useViewportMatch } from '../../../shared/useViewportMatch';
import { speechPresets } from './AiSpeechField';
import { useEffect, useState, type ReactNode } from 'react';
import { TIME_FIELDS, type CustomScriptDto, type ScriptDto } from '@ticktale/protocol';
import { AlertTriangle, BookOpen, Bot, ChevronRight, Minus, Plus, RefreshCw } from 'lucide-react';
import { ScriptPicker } from './ScriptPicker';
import { Modal } from '../../../shared/ui/Modal';
import { Field } from '../../../shared/ui/Field';
import { localScripts } from '../../scripts/localScripts';
import { scriptsApi } from '../../scripts/transport';
import { useGuestExit } from '../../single-player/guest';
import { guestAiRestricted, guestViewer, type RoomSnapshot } from '../model';
import type { SendCommand } from '../panels/types';
import './setup-controls.css';

export type AiConfigIssue =
  | 'unconfigured'
  | 'unavailable'
  | 'trial-exhausted'
  | 'trial-daily-limit'
  | 'trial-disabled'
  | 'trial-seat-limit';

export function aiConfigIssueCopy(issue: AiConfigIssue, maxAiSeats?: number): {
  title: string;
  alert: string;
  modal: string;
  actionLabel?: string;
} {
  switch (issue) {
    case 'unavailable':
      return {
        title: '暂未启用 AI 配置',
        alert: '当前服务器尚未启用 AI 配置，暂时无法使用 AI 说书人或 AI 玩家，请联系管理员。',
        modal: '当前服务器尚未启用 AI 模型配置，暂时无法使用 AI 说书人或 AI 玩家，请联系管理员处理。',
      };
    case 'trial-exhausted':
      return {
        title: '本账号今日体验额度已用完',
        alert: '本账号今日免费体验额度已用完，每天 04:00（北京时间）刷新。可先配置个人模型继续游戏。',
        modal: '本账号今日免费体验额度已用完，每天 04:00（北京时间）刷新。你也可以前往 AI 设置页配置个人模型继续开局，不会退出当前房间。',
        actionLabel: '去配置个人模型',
      };
    case 'trial-daily-limit':
      return {
        title: '今日全站体验额度已用完',
        alert: '今日全站免费体验额度已用完，每天 04:00（北京时间）刷新。可先配置个人模型继续游戏。',
        modal: '今日全站免费体验额度已用完，每天 04:00（北京时间）刷新。你也可以前往 AI 设置页配置个人模型继续开局。',
        actionLabel: '去配置个人模型',
      };
    case 'trial-disabled':
      return {
        title: '免费体验当前不可用',
        alert: '平台免费体验通道当前不可用，请前往 AI 设置页切换为个人模型配置。',
        modal: '平台免费体验通道当前未开启或暂不支持此账号，请前往 AI 设置页配置或切换为个人模型后再开局。',
        actionLabel: '前往 AI 设置',
      };
    case 'trial-seat-limit': {
      const limitText = maxAiSeats ? `免费体验模式单局最多支持 ${maxAiSeats} 位 AI 玩家` : '当前 AI 玩家数量超出体验模式限制';
      return {
        title: '超出体验模式 AI 席位上限',
        alert: `${limitText}，请减少 AI 席位或前往 AI 设置页切换为个人模型。`,
        modal: `${limitText}。你可以减少房间内的 AI 席位，或前往 AI 设置页切换为个人模型配置。`,
        actionLabel: '前往 AI 设置',
      };
    }
    default:
      return {
        title: getCopy().t('需要先配置 AI 模型'),
        alert: getCopy().t('当前房主账号尚未配置可用 AI 模型，开局后 AI 将无法发言或行动。'),
        modal: getCopy().t('AI 说书人与 AI 玩家会使用房主账号的 AI 模型配置。你当前尚未配置可用模型（或已有预设已失效），直接开局会导致 AI 无法发言或行动。'),
        actionLabel: getCopy().t('去配置 AI 模型'),
      };
  }
}

export function AiConfigAlert({ issue, maxAiSeats, onConfigure }: {
  issue: AiConfigIssue;
  maxAiSeats?: number;
  onConfigure?(): void;
}) {
  const copy = aiConfigIssueCopy(issue, maxAiSeats);
  return <div className="game-callout game-callout--warning storyteller-mode__alert" role="status">
    <p>{copy.alert}</p>
    {copy.actionLabel && onConfigure && <button type="button" className="button button--secondary" onClick={onConfigure}>{copy.actionLabel}</button>}
  </div>;
}

export type StorytellerSwitchProps = {
  canTakeStoryteller?: boolean;
  canUseAiStoryteller?: boolean;
  onTakeStoryteller?(): void;
  onUseAiStoryteller?(): void;
};

export function getSeatBounds(snapshot: RoomSnapshot, simulation = false) {
  const seatMin = snapshot.script?.minPlayers ?? 5;
  const seatMax = snapshot.script?.maxPlayers ?? 15;
  if (simulation) return { min: seatMin, max: seatMax };
  const aiIds = new Set(snapshot.roomMembers.filter(member => member.aiControlled).map(member => member.id));
  const humanSeats = regularSeats(snapshot).flatMap(seat => seat.playerId && !aiIds.has(seat.playerId) ? [seat.number] : []);
  return { min: Math.max(seatMin, ...humanSeats), max: seatMax };
}

export function StorytellerModeSection({ snapshot, disabled, send, canTakeStoryteller = false, canUseAiStoryteller = false, onTakeStoryteller, onUseAiStoryteller }: StorytellerSwitchProps & {
  snapshot: RoomSnapshot;
  disabled: boolean;
  send: SendCommand;
}) {
  const { t } = useCopy();
  const compact = useViewportMatch(compactViewportQuery);
  const isAi = snapshot.storytellerKind === 'ai';
  const failed = isAi && snapshot.storytellerControl?.status === 'failed';
  const locked = snapshot.phase !== 'setup' || !!snapshot.rolesDealt;
  const showSwitch = !locked && ((canTakeStoryteller && !!onTakeStoryteller) || (canUseAiStoryteller && !!onUseAiStoryteller));
  if (!isAi && !showSwitch) return null;

  return <section className="game-section storyteller-mode" aria-label={t('主持方式')}>
    <div className="section-heading">
      <h3>{t('主持方式')}</h3>
      <span className={`pill${failed ? ' pill--warning' : ''}`}>
        {failed ? <AlertTriangle size={13} aria-hidden="true" /> : isAi ? <Bot size={13} aria-hidden="true" /> : <BookOpen size={13} aria-hidden="true" />}
        {failed ? 'AI 主持暂停' : isAi ? 'AI 说书人' : t('真人说书人')}
      </span>
    </div>
    {failed && <div className="game-callout game-callout--warning storyteller-mode__alert" role="status">
      <p>模型处理失败，原行动仍保留。</p>
      {snapshot.isRoomHost && !guestAiRestricted(snapshot) && <button type="button" className="button button--secondary" disabled={disabled} onClick={() => send({ type: 'retryStoryteller' })}>
        <RefreshCw size={14} aria-hidden="true" />重试 AI 主持
      </button>}
    </div>}
    <div className="storyteller-mode__bar">
      <p className="muted">
        {guestAiRestricted(snapshot) && canTakeStoryteller ? t('游客可以主持真人局，请选择「由我主持」。') : isAi
          ? t('AI 将主持本局并在开局时随机分发角色，不占玩家座位。')
          : t('准备阶段可由真人主持并手动预设角色，或一键交由 AI 说书人主持。')}
      </p>
      {showSwitch && <div className="button-row">
        {canTakeStoryteller && onTakeStoryteller && <button type="button" className={compact ? 'text-button setup-tool' : 'button button--secondary'} disabled={disabled} onClick={onTakeStoryteller}>{t('由我主持')}</button>}
        {canUseAiStoryteller && onUseAiStoryteller && <button type="button" className={compact ? 'text-button setup-tool' : 'button button--secondary'} disabled={disabled} onClick={onUseAiStoryteller}>{t('交给 AI 说书人')}</button>}
      </div>}
    </div>
  </section>;
}

/** 剧本库按账号读取；只有还能换剧本时（含 AI 主持下的房主）才需要，本局锁定后不再请求。面板重新挂载会重试。 */
function useLibraryScripts(enabled: boolean, local: boolean) {
  const [scripts, setScripts] = useState<CustomScriptDto[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    setScripts(undefined);
    setError('');
    (local ? Promise.resolve().then(localScripts) : scriptsApi.list())
      .then(items => {
        if (alive) setScripts(added => added ? [...added, ...items.filter(item => !added.some(row => row.id === item.id))] : items);
      })
      .catch(failure => { if (alive) setError(failure instanceof Error ? failure.message : '剧本库读取失败'); });
    return () => { alive = false; };
  }, [enabled, local]);
  function onSaved(script: CustomScriptDto) {
    setScripts(current => [script, ...(current ?? []).filter(item => item.id !== script.id)]);
  }
  return { scripts, error, onSaved };
}

export function ScriptSelectorSection({ snapshot, mode, locked, disabled, onSelect }: {
  snapshot: RoomSnapshot;
  mode: 'storyteller' | 'ai';
  locked: boolean;
  disabled: boolean;
  onSelect(script: ScriptDto): void;
}) {
  const { t } = useCopy();
  const compact = useViewportMatch(compactViewportQuery);
  const canChoose = !locked && (mode !== 'ai' || (snapshot.isRoomHost === true && !guestAiRestricted(snapshot)));
  const local = !!useGuestExit() || !!document.querySelector('meta[name="local-rehearsal"]');
  const guest = local || guestViewer(snapshot);
  const { scripts: library, error, onSaved } = useLibraryScripts(canChoose && (local || !guest), local);
  if (canChoose) return <ScriptPicker snapshot={snapshot} mode={mode} disabled={disabled}
    guest={guest} library={library} libraryError={error} onSelect={onSelect} onSaved={onSaved} />;

  const badge = locked ? '本局已锁定' : '仅房主可调整';
  const name = snapshot.script ? getCopy().scriptName(snapshot.script.id, snapshot.script.name) : t('未选择剧本');
  if (compact) return <div className="setup-script-summary">{t('剧本')}<strong>{name}</strong><span className="muted">{badge}</span></div>;
  return <section className="game-section">
    <div className="section-heading"><h3>{t('选择剧本')}</h3><span className="pill">{badge}</span></div>
    <strong>{name}</strong>
  </section>;
}

export function ExtraSettings({ snapshot, dirty, children }: { snapshot: RoomSnapshot; dirty: boolean; children: ReactNode }) {
  const { t, english, label } = useCopy();
  const { minSeconds, maxSeconds } = snapshot.deliveryDelay;
  const delay = maxSeconds ? english ? `${minSeconds}–${maxSeconds}s delay` : label(`延迟 ${minSeconds}–${maxSeconds} 秒`) : t('无延迟');
  return <CompactGroup title={t('更多设置')} summary={dirty ? <span className="settings-dirty-tag">{t('未保存')}</span>
    : guestAiRestricted(snapshot) ? delay : english ? `${delay} · ${label(speechPresets[snapshot.aiSpeech.preset])}` : label(`${delay} · ${speechPresets[snapshot.aiSpeech.preset]}节奏`)}>{children}</CompactGroup>;
}

export function TimeConfigSection({ snapshot, disabled, send, statusText, isFieldDisabled }: {
  snapshot: RoomSnapshot;
  disabled: boolean;
  send: SendCommand;
  statusText: string;
  isFieldDisabled(key: typeof TIME_FIELDS[number]['key']): boolean;
}) {
  const { t } = useCopy();
  const compact = useViewportMatch(compactViewportQuery);
  const [open, setOpen] = useState(false);
  const fields = TIME_FIELDS.map(field => (
    <TimeField key={field.key} field={field} value={snapshot.times[field.key]} disabled={disabled || isFieldDisabled(field.key)} send={send} />
  ));
  if (compact) return <>
    <button className="compact-link setup-time-trigger" type="button" aria-haspopup="dialog" aria-expanded={open}
      aria-label={t('时间配置')} onClick={() => setOpen(true)}>
      {t('时间配置')}<span>{t('公聊')} {snapshot.times.chat} {t('秒')}</span><ChevronRight size={16} />
    </button>
    {open && <Modal title={t('时间配置')} onClose={() => setOpen(false)}>
      <div className="setup-time-dialog">
        <p className="muted">{statusText}</p>
        {fields}
      </div>
    </Modal>}
  </>;
  return <section className="game-section setup-time">
    <div className="section-heading">
      <h3>{t('时间配置')}</h3>
      <span className="muted">{statusText}</span>
    </div>
    <div className="time-fields time-fields--phases">{fields}</div>
  </section>;
}

function TimeField({ field, value, disabled, send }: { field: typeof TIME_FIELDS[number]; value: number; disabled: boolean; send: SendCommand }) {
  const { t } = useCopy();
  const compact = useViewportMatch(compactViewportQuery);
  const [draft, setDraft] = useState(String(value));
  const [error, setError] = useState('');
  useEffect(() => { setDraft(String(value)); setError(''); }, [value]);
  const commit = () => {
    if (disabled) return;
    const next = Number(draft);
    if (!Number.isInteger(next) || next < field.min || next > field.max) { setError(getCopy().english ? `Enter a whole number from ${field.min} to ${field.max}.` : getCopy().label(`请输入 ${field.min}–${field.max} 之间的整数`)); return; }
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
      <span>{getCopy().label(field.label)}</span>
      <button type="button" className="icon-button" aria-label={`${getCopy().english ? 'Decrease ' : getCopy().label('减少')}${getCopy().label(field.label)}`} disabled={disabled || current <= field.min}
        onPointerDown={event => event.preventDefault()} onClick={() => adjust(-step)}><Minus size={16} /></button>
      <input type="number" inputMode="numeric" aria-label={getCopy().label(field.label)} min={field.min} max={field.max} disabled={disabled}
        value={draft} onChange={event => setDraft(event.target.value)} onBlur={commit}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} />
      <small>{t('秒')}</small>
      <button type="button" className="icon-button" aria-label={`${getCopy().english ? 'Increase ' : getCopy().label('增加')}${getCopy().label(field.label)}`} disabled={disabled || current >= field.max}
        onPointerDown={event => event.preventDefault()} onClick={() => adjust(step)}><Plus size={16} /></button>
      {error && <span className="field__error" role="alert">{error}</span>}
    </div>;
  }
  return <Field label={getCopy().label(field.label)} error={error} hint={`${field.min}–${field.max} ${getCopy().t('秒')}`}>
    <input aria-label={getCopy().label(field.label)} type="number" min={field.min} max={field.max} step={1} value={draft} disabled={disabled}
      onChange={event => setDraft(event.target.value)} onBlur={commit}
      onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} />
  </Field>;
}

export function AiPlayersLink({ snapshot, onOpen, disabled }: { snapshot: RoomSnapshot; onOpen(): void; disabled: boolean }) {
  const { t } = useCopy();
  const count = snapshot.roomMembers.filter(member => member.aiControlled).length;
  const vacant = snapshot.seats.filter(seat => !seat.playerId).length;
  return <button type="button" className="setup-ai-players" aria-label={t('配置 AI 玩家')} onClick={onOpen} disabled={disabled}>
    <Bot size={17} aria-hidden="true" />{t('配置 AI 玩家')}
    <span>{count} {t('位 AI ·')} {vacant} {t('个空位')}</span><ChevronRight size={16} aria-hidden="true" />
  </button>;
}

/** 加减按钮直接调整一席，正式房间手输人数需确认。 */
export function SeatCountField({ count, min, max, disabled, send, onDirty }: { onDirty(dirty: boolean): void; count: number; min: number; max: number; disabled: boolean; send: SendCommand }) {
  const { t } = useCopy();
  const [draft, setDraft] = useState(String(count));
  useEffect(() => setDraft(String(count)), [count]);
  const next = Number(draft);
  const pending = next !== count;
  useEffect(() => {
    onDirty(pending);
    return () => onDirty(false);
  }, [pending, onDirty]);
  const canCommit = !disabled && Number.isInteger(next) && pending && next >= min && next <= max;
  const commit = () => {
    if (canCommit) send({ type: 'setSeatCount', value: next });
  };
  return <div className="setup-seat-editor">
    <span>{t('座位人数')}</span>
    <div className="setup-seat-stepper">
      <button type="button" aria-label={t('减少座位')} disabled={disabled || pending || count <= min} onClick={() => send({ type: 'setSeatCount', value: count - 1 })}><Minus size={16} /></button>
      <input type="number" aria-label={t('座位人数')} inputMode="numeric" min={min} max={max} value={draft} disabled={disabled}
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); commit(); } }} />
      <button type="button" aria-label={t('增加座位')} disabled={disabled || pending || count >= max} onClick={() => send({ type: 'setSeatCount', value: count + 1 })}><Plus size={16} /></button>
    </div>
    {pending && <div className="setup-seat-confirm">
      <button type="button" className="text-button" onClick={() => setDraft(String(count))}>{t('取消')}</button>
      <button type="button" className="text-button" aria-label={t('确认座位人数')} disabled={!canCommit} onClick={commit}>{t('确认')}</button>
    </div>}
  </div>;
}
