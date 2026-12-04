import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, BookOpenText, Check, Copy, DoorOpen, KeyRound, LoaderCircle, ShieldCheck, Users, VenetianMask } from 'lucide-react';
import type { RoomEntry, UserProfile } from '../../shared/types';
import { Field } from '../../shared/ui/Field';
import { Modal } from '../../shared/ui/Modal';
import { RoomEntrySteps } from '../../shared/ui/RoomEntrySteps';
import { HttpFailure } from '../../shared/network';
import { hasPreviousView } from '../../shared/viewHistory';
import { PasswordInput } from '../../shared/ui/PasswordInput';
import type { Notify } from '../../shared/ui/useToast';
import { useCountdown } from './useCountdown';
import { joinFailureState, validateRoomCode, validateRoomKey, validateRoomTitle } from './validation';
import { createRemoteRoom, joinRemoteRoom } from './roomsApi';

export { ClockLobby as LobbyHome } from './ClockLobby';
export function IdentityPage({ onNavigate, onBack }: { onNavigate: (page: 'create' | 'join') => void; onBack(): void }) {
  return <main className="account-main identity-page"><button type="button" className="back-link" onClick={onBack}><ArrowLeft size={16} />返回上一页</button><div className="center-heading"><h1>选择入座方式</h1><p>开设一间新房主持对局，或凭房号加入同伴的圆桌。</p></div><div className="identity-cards"><button type="button" aria-label="创建房间" className="identity-card identity-card--storyteller" onClick={() => onNavigate('create')}><div className="identity-card__art"><BookOpenText size={83} strokeWidth={.85} /><span className="identity-orbit" /></div><h2>创建房间</h2><p>亲自担任说书人，或交由 AI 主持</p><ul><li>执掌魔典，主导昼夜流转</li><li>交由 AI 主持，亲自入座推理</li><li>分享房号与密钥，邀请同伴加入</li></ul><span className="identity-card__action">创建新房间<ArrowRight size={20} /></span></button><button type="button" aria-label="加入房间" className="identity-card identity-card--player" onClick={() => onNavigate('join')}><div className="identity-card__art"><VenetianMask size={83} strokeWidth={.85} /><span className="identity-orbit" /></div><h2>加入房间</h2><p>凭房号与密钥，加入同伴的房间</p><ul><li>输入六位房间 ID 定位对局</li><li>验证房间密钥即可入座</li><li>在对话与投票中分辨真伪</li></ul><span className="identity-card__action">加入已有房间<ArrowRight size={20} /></span></button></div><p className="identity-note"><ShieldCheck size={15} />请妥善保管房间 ID 与密钥，仅分享给本局同伴。</p></main>;
}

export function RoomForm({ creating, profile, onNavigate, onEnterRoom, onResume, onRefreshActiveRoom, activeRoom, notify }: { creating: boolean; profile: UserProfile; onNavigate: (page: 'identity') => void; onEnterRoom: (room: RoomEntry) => void; onResume: () => void; onRefreshActiveRoom?: () => Promise<RoomEntry | null>; activeRoom?: RoomEntry | null; notify: Notify }) {
  const [values, setValues] = useState({ title: '', code: '', key: '' });
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const [globalError, setGlobalError] = useState('');
  const [hasActive, setHasActive] = useState(false);
  const [cooldown, setCooldown] = useState<{ code: string; until: number }>({ code: '', until: 0 });
  const [created, setCreated] = useState<RoomEntry | null>(null);
  const [copied, setCopied] = useState(false);
  const remaining = useCountdown(cooldown.code === values.code ? cooldown.until : 0);
  const [redirectAt, setRedirectAt] = useState(0);
  const redirectRemaining = useCountdown(redirectAt);
  useEffect(() => { if (!created || !redirectAt) return; const timer = setTimeout(() => { setRedirectAt(0); onEnterRoom(created); }, Math.max(0, redirectAt - Date.now())); return () => clearTimeout(timer); }, [created, redirectAt, onEnterRoom]);
  const getError = (field: 'title' | 'code' | 'key', value: string) => field === 'title' ? validateRoomTitle(value) : field === 'code' ? validateRoomCode(value) : validateRoomKey(value);
  const valid = !getError(creating ? 'title' : 'code', creating ? values.title : values.code) && !getError('key', values.key);
  const change = (field: 'title' | 'code' | 'key', value: string) => { setValues(current => ({ ...current, [field]: value })); setErrors(current => ({ ...current, [field]: undefined })); setGlobalError(''); setHasActive(false); };
  async function submit(event: FormEvent) {
    event.preventDefault(); if (!valid || busy || remaining) return;
    setBusy(true); setGlobalError('');
    try {
      const room = creating ? await createRemoteRoom(profile, values.title, values.key) : await joinRemoteRoom(profile, values.code, values.key);
      setValues(current => ({ ...current, key: '' }));
      if (creating) { setCreated(room); setRedirectAt(Date.now() + 5000); } else onEnterRoom(room);
    } catch (error) {
      const failure = error instanceof HttpFailure ? error : new HttpFailure(error instanceof Error ? error.message : '网络异常，请检查网络后重试', 0, 'network');
      if (['wrong-room-key', 'room-not-found', 'join-cooldown', 'room-key-cooldown', 'active-room', 'invalid-room'].includes(failure.code ?? '')) setGlobalError(failure.message);
      else notify(failure.message, 'error');
      if (!creating) { const next = joinFailureState(failure.code ?? 'network', values); setValues(current => ({ ...current, code: next.code, key: next.key })); if (next.focus) requestAnimationFrame(() => document.getElementById(`room-${next.focus}`)?.focus()); }
      if ((failure.code === 'join-cooldown' || failure.code === 'room-key-cooldown')) setCooldown({ code: values.code, until: Date.now() + (failure.retryAfterMs ?? 60_000) });
      if (failure.code === 'active-room') { setHasActive(true); await onRefreshActiveRoom?.(); }
    } finally { setBusy(false); }
  }
  return <main className="account-main room-entry-page"><button type="button" className="back-link" onClick={() => { if (hasPreviousView()) history.back(); else onNavigate('identity'); }}><ArrowLeft size={16} />返回进入方式</button><div className="room-entry-layout"><div className="room-entry-copy"><span className="eyebrow">{creating ? 'SET THE SCENE' : 'YOUR SEAT AWAITS'}</span><h1>{creating ? '开设今夜的房间。' : '圆桌已有虚位。'}</h1><p>{creating ? '为房间命名并设定密钥，分享给同伴即可开局。' : '向同伴获取六位房间 ID 与密钥，验证后即可入座。'}</p><div className="room-entry-emblem">{creating ? <BookOpenText size={115} strokeWidth={.75} /> : <DoorOpen size={115} strokeWidth={.75} />}</div><RoomEntrySteps flow={creating ? 'create' : 'join'} current="room" /></div><section className="room-entry-form panel"><div className="room-entry-form__header">{creating ? <BookOpen size={25} /> : <Users size={25} />}<div><h2>{creating ? '创建房间' : '加入房间'}</h2><p>{creating ? '创建后你将作为说书人进入房间' : '加入后在房间中选择玩家座位'}</p></div></div><form className="form-grid" onSubmit={submit} noValidate>
    {creating ? <Field label="房间名称" error={errors.title} hint="1–20 个字符"><input name="title" value={values.title} maxLength={20} placeholder="例如：周五晚暗流局" onChange={event => change('title', event.target.value)} onBlur={() => setErrors(current => ({ ...current, title: getError('title', values.title) }))} autoFocus /></Field> : <Field label="房间 ID" error={errors.code} hint="同伴提供的 6 位数字"><input id="room-code" name="code" value={values.code} maxLength={6} inputMode="numeric" autoComplete="off" placeholder="输入 6 位房间 ID" onChange={event => change('code', event.target.value)} onBlur={() => setErrors(current => ({ ...current, code: getError('code', values.code) }))} autoFocus /></Field>}
    {<Field label="房间密钥" error={errors.key} hint={creating ? '4–16 位字母、数字或常用符号' : '请向说书人或本局同伴获取密钥'}><PasswordInput id="room-key" name="key" value={values.key} autoComplete="off" maxLength={creating ? 16 : undefined} placeholder={creating ? '设置房间密钥' : '输入房间密钥'} onChange={event => change('key', event.target.value)} onBlur={() => setErrors(current => ({ ...current, key: getError('key', values.key) }))} /></Field>}
    {globalError && <p className="inline-error" role="alert">{globalError}</p>}{hasActive && <p className="room-form-note">{activeRoom && <span>{activeRoom.title} · 房间 {activeRoom.id}</span>}<button type="button" className="text-button" onClick={onResume}>前往已有房间<ArrowRight size={15} /></button></p>}
    <button type="submit" className="button button--primary button--wide" disabled={!valid || busy || remaining > 0}>{busy ? <LoaderCircle className="spin" size={17} /> : <KeyRound size={17} />}{remaining ? `${remaining} 秒后重试` : busy ? (creating ? '正在创建…' : '正在加入…') : creating ? '创建房间' : '加入房间'}{!busy && !remaining && <ArrowRight size={17} />}</button></form>
    <p className="room-form-note"><ShieldCheck size={15} />{'请将房间 ID 与密钥分享给同伴。'}</p></section></div>
    {created && <Modal title="房间创建成功！" onClose={() => { setRedirectAt(0); onEnterRoom(created); }} dismissible={false} footer={<button type="button" className="button button--primary" onClick={() => { setRedirectAt(0); onEnterRoom(created); }}>进入房间<ArrowRight size={16} /></button>}><p className="muted">{'把房间 ID 和你设置的密钥分享给同伴。'}</p><div className="created-room-code"><span>房间 ID</span><strong>{created.id}</strong><button className="button button--secondary" type="button" onClick={async () => { try { await navigator.clipboard.writeText(created.id); setCopied(true); } catch { notify('复制失败，请手动选择房间 ID 复制', 'error'); } }}>{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? '已复制' : '复制房间 ID'}</button></div><p className="muted">{redirectAt ? `${redirectRemaining} 秒后自动进入房间。` : '进入房间后即可开始准备，也可以把主持交给 AI。'}</p></Modal>}
  </main>;
}
