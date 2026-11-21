import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, Check, Copy, DoorOpen, Feather, KeyRound, LoaderCircle, Moon, Search, ShieldCheck, Sparkles, Users, VenetianMask } from 'lucide-react';
import type { RoomEntry, UserProfile } from '../../shared/types';
import { Field } from '../../shared/ui/Field';
import { Modal } from '../../shared/ui/Modal';
import { RoomEntrySteps } from '../../shared/ui/RoomEntrySteps';
import { HttpFailure } from '../../shared/network';
import { PasswordInput } from '../../shared/ui/PasswordInput';
import type { Notify } from '../../shared/ui/useToast';
import { useCountdown } from './useCountdown';
import { joinFailureState, validateRoomCode, validateRoomKey, validateRoomTitle } from './validation';
import { createRemoteRoom, joinRemoteRoom } from './roomsApi';

export function LobbyHome({ profile, onNavigate, activeRoom, onResume, onEnterSinglePlayer }: { profile: UserProfile; onNavigate: (page: 'identity' | 'game-modes' | 'wiki') => void; activeRoom: RoomEntry | null; onResume: () => void; onEnterSinglePlayer?(): void }) {
  const sharedEntry = import.meta.env.VITE_SHARED_ROOM_ENTRY === 'true';
  return <main className="account-main lobby-page"><div className="lobby-hero"><div className="lobby-hero__copy"><p className="lobby-welcome">欢迎回来，{profile.displayName}</p><h1>每一次钟响，<br />都是新故事的开端。</h1><p className="muted">找到你的座位。让谎言与真相，在今夜相遇。</p></div><div className="lobby-hero__art" aria-hidden="true"><img src="/art/clocktower-poster.webp" alt="" /></div></div>
    {activeRoom && <div className="resume-banner"><ClockIcon /><div><strong>你的故事还没有结束</strong><p>{activeRoom.title} · 房间 {activeRoom.id}</p></div><button type="button" className="button button--secondary" onClick={onResume}>返回房间<ArrowRight size={16} /></button></div>}
    <div className="lobby-card-heading"><span>选择你的下一步</span></div>
    <div className="lobby-cards"><button type="button" className="entry-card entry-card--start" aria-label={sharedEntry ? '开始游戏，创建或加入房间' : '开始游戏，选择单人对局或多人联机'} onClick={() => onNavigate(sharedEntry ? 'identity' : 'game-modes')}><div className="entry-card__icon"><VenetianMask size={50} strokeWidth={1.15} /></div><h2>开始游戏</h2><p>{sharedEntry ? '创建或加入房间，与真人或 AI 同桌' : '单人入座，或与同伴联机开局'}</p><span className="entry-card__footer">故事即将开场<ArrowRight size={20} /></span></button>
      {onEnterSinglePlayer && <button type="button" className="entry-card" aria-label="单人模拟，选择自由模拟或AI说书" onClick={onEnterSinglePlayer}><div className="entry-card__icon"><BookOpen size={47} strokeWidth={1.15} /><Feather className="entry-card__accent" size={25} /></div><h2>拟想对决</h2><p>自由模拟或 AI 说书，一人演绎完整对局</p><span className="entry-card__footer">选择模拟方式<ArrowRight size={20} /></span></button>}
      <button type="button" className="entry-card" aria-label="打开钟楼百科，查询 72 个角色的能力" onClick={() => onNavigate('wiki')}><div className="entry-card__icon"><Search size={47} strokeWidth={1.15} /><Sparkles className="entry-card__accent" size={23} /></div><h2>钟楼 Wiki</h2><p>查询角色技能与游戏规则百科</p><span className="entry-card__footer">进入百科<ArrowRight size={20} /></span></button></div>
    <footer className="lobby-footer"><span>The TickTale</span><p>一切故事，始于信任。</p><span>v0.1</span></footer>
  </main>;
}
function ClockIcon() { return <Moon size={23} className="gold" />; }
export function IdentityPage({ onNavigate }: { onNavigate: (page: 'lobby' | 'create' | 'join') => void }) {
  return <main className="account-main identity-page"><button type="button" className="back-link" onClick={() => onNavigate('lobby')}><ArrowLeft size={16} />返回大厅</button><div className="center-heading"><h1>今夜，你将以何种方式入座？</h1><p>亲手拉开帷幕，或循着钟声赴约——小镇已为你留好座位。</p></div><div className="identity-cards"><button type="button" aria-label="创建房间" className="identity-card identity-card--storyteller" onClick={() => onNavigate('create')}><div className="identity-card__art"><BookOpen size={83} strokeWidth={.85} /><span className="identity-orbit" /></div><h2>创建房间</h2><p>自己司掌说书，或使用 AI 说书人的力量</p><ul><li>执掌魔典，引导每一夜与白天</li><li>交给 AI 主持，安心入座参与推理</li><li>分享房号与密钥，邀请同伴赴约</li></ul><span className="identity-card__action">拉开今夜的帷幕<ArrowRight size={20} /></span></button><button type="button" aria-label="加入房间" className="identity-card identity-card--player" onClick={() => onNavigate('join')}><div className="identity-card__art"><VenetianMask size={83} strokeWidth={.85} /><span className="identity-orbit" /></div><h2>加入房间</h2><p>输入房号与密钥，找到属于你的座位</p><ul><li>凭六位房号找到今夜的小镇</li><li>用房间密钥推开那扇门</li><li>在对话与推理中追寻真相</li></ul><span className="identity-card__action">走入这座小镇<ArrowRight size={20} /></span></button></div><p className="identity-note"><ShieldCheck size={15} />请保守房号与密钥的秘密，点击卡片即可继续。</p></main>;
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
      notify(creating ? '房间创建成功！' : '加入房间成功！', 'success');
      setValues(current => ({ ...current, key: '' }));
      if (creating) { setCreated(room); setRedirectAt(Date.now() + 5000); } else onEnterRoom(room);
    } catch (error) {
      const failure = error instanceof HttpFailure ? error : new HttpFailure(error instanceof Error ? error.message : '网络异常，请检查网络后重试', 0, 'network');
      setGlobalError(failure.message); notify(failure.message, 'error');
      if (!creating) { const next = joinFailureState(failure.code ?? 'network', values); setValues(current => ({ ...current, code: next.code, key: next.key })); if (next.focus) requestAnimationFrame(() => document.getElementById(`room-${next.focus}`)?.focus()); }
      if ((failure.code === 'join-cooldown' || failure.code === 'room-key-cooldown')) setCooldown({ code: values.code, until: Date.now() + (failure.retryAfterMs ?? 60_000) });
      if (failure.code === 'active-room') { setHasActive(true); await onRefreshActiveRoom?.(); }
    } finally { setBusy(false); }
  }
  return <main className="account-main room-entry-page"><button type="button" className="back-link" onClick={() => onNavigate('identity')}><ArrowLeft size={16} />返回进入方式</button><div className="room-entry-layout"><div className="room-entry-copy"><span className="eyebrow">{creating ? 'SET THE SCENE' : 'YOUR SEAT AWAITS'}</span><h1>{creating ? '拉开今夜的帷幕。' : '有人在钟楼等你。'}</h1><p>{creating ? '为你的故事起一个名字，把密钥交给同伴。其余的，留给今夜。' : '向同伴获取六位房间 ID 与房间密钥，穿过小镇的门，找到你的座位。'}</p><div className="room-entry-emblem">{creating ? <BookOpen size={115} strokeWidth={.75} /> : <DoorOpen size={115} strokeWidth={.75} />}</div><RoomEntrySteps flow={creating ? 'create' : 'join'} current="room" /></div><section className="room-entry-form panel"><div className="room-entry-form__header">{creating ? <BookOpen size={25} /> : <Users size={25} />}<div><h2>{creating ? '创建房间' : '加入房间'}</h2><p>{creating ? '创建后选择自己说书或 AI 主持' : '加入后在房间中选择玩家座位'}</p></div></div><form className="form-grid" onSubmit={submit} noValidate>
    {creating ? <Field label="房间名称" error={errors.title} hint="1–20 个字符，给今夜一个特别的名字"><input name="title" value={values.title} maxLength={20} placeholder="例如：鸦影镇 · 今夜无眠" onChange={event => change('title', event.target.value)} onBlur={() => setErrors(current => ({ ...current, title: getError('title', values.title) }))} autoFocus /></Field> : <Field label="房间 ID" error={errors.code} hint="同伴提供的 6 位数字"><input id="room-code" name="code" value={values.code} maxLength={6} inputMode="numeric" autoComplete="off" placeholder="输入 6 位房间 ID" onChange={event => change('code', event.target.value)} onBlur={() => setErrors(current => ({ ...current, code: getError('code', values.code) }))} autoFocus /></Field>}
    {<Field label="房间密钥" error={errors.key} hint={creating ? '4–16 位字母、数字或常用符号' : '仅向说书人和本局同伴索取密钥'}><PasswordInput id="room-key" name="key" value={values.key} autoComplete="off" maxLength={creating ? 16 : undefined} placeholder={creating ? '设置房间密钥' : '输入房间密钥'} onChange={event => change('key', event.target.value)} onBlur={() => setErrors(current => ({ ...current, key: getError('key', values.key) }))} /></Field>}
    {globalError && <p className="inline-error" role="alert">{globalError}</p>}{hasActive && <p className="room-form-note">{activeRoom && <span>{activeRoom.title} · 房间 {activeRoom.id}</span>}<button type="button" className="text-button" onClick={onResume}>前往已有房间<ArrowRight size={15} /></button></p>}
    <button type="submit" className="button button--primary button--wide" disabled={!valid || busy || remaining > 0}>{busy ? <LoaderCircle className="spin" size={17} /> : <KeyRound size={17} />}{remaining ? `${remaining} 秒后重试` : busy ? (creating ? '正在创建…' : '正在加入…') : creating ? '创建房间' : '加入房间'}{!busy && !remaining && <ArrowRight size={17} />}</button></form>
    <p className="room-form-note"><ShieldCheck size={15} />{'请将房间 ID 与密钥分享给同伴。'}</p></section></div>
    {created && <Modal title="房间创建成功！" onClose={() => { setRedirectAt(0); onEnterRoom(created); }} dismissible={false} footer={<button type="button" className="button button--primary" onClick={() => { setRedirectAt(0); onEnterRoom(created); }}>下一步：选择说书人<ArrowRight size={16} /></button>}><p className="muted">{'把房间 ID 和你设置的密钥分享给同伴。'}</p><div className="created-room-code"><span>房间 ID</span><strong>{created.id}</strong><button className="button button--secondary" type="button" onClick={async () => { try { await navigator.clipboard.writeText(created.id); setCopied(true); notify('已复制', 'success'); } catch { notify('复制失败，请手动选择房间 ID 复制', 'error'); } }}>{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? '已复制' : '复制房间 ID'}</button></div><p className="muted">{redirectAt ? `${redirectRemaining} 秒后自动进入说书人选择。` : '下一步选择由你说书，或使用 AI 主持。'}</p></Modal>}
  </main>;
}
