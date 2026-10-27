import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, Check, Copy, DoorOpen, Feather, KeyRound, LoaderCircle, Moon, Search, ShieldCheck, Sparkles, Sun, Users, VenetianMask } from 'lucide-react';
import type { RoomEntry, UserProfile } from '../../shared/types';
import { Field, Modal } from '../../shared/ui';
import { DEMO_ROOM, FlowError } from '../account/demoTransport';
import type { DemoTransport } from '../account/demoTransport';
import { PasswordInput, useCountdown } from '../account/AuthForms';
import type { AccountPage, Notify } from '../account/AuthForms';
import { joinFailureState, validateRoomCode, validateRoomKey, validateRoomTitle } from './validation';

export function LobbyHome({ profile, onNavigate, onPreview, activeRoom, onResume, notify }: { profile: UserProfile; onNavigate: (page: AccountPage) => void; onPreview: (viewer: 'player' | 'storyteller', scenario: 'night' | 'day') => void; activeRoom: RoomEntry | null; onResume: () => void; notify: Notify }) {
  return <main className="account-main lobby-page"><div className="lobby-hero"><div className="lobby-hero__copy"><span className="eyebrow">THE TOWN IS WAITING</span><p className="lobby-welcome">欢迎回来，{profile.displayName}</p><h1>每一次钟响，<br />都是新故事的开端。</h1><p className="muted">找到你的座位。让谎言与真相，在今夜相遇。</p></div><div className="lobby-hero__art" aria-hidden="true"><div className="lobby-moon" /><img src="/login-background-tower.webp" alt="" /><span className="lobby-hero__caption">RAVENSWOOD · AFTER DUSK</span></div></div>
    {activeRoom && <div className="resume-banner"><ClockIcon /><div><strong>你的故事还没有结束</strong><p>{activeRoom.title} · 房间 {activeRoom.id}</p></div><button type="button" className="button button--secondary" onClick={onResume}>返回房间<ArrowRight size={16} /></button></div>}
    <div className="lobby-card-heading"><span className="eyebrow">WHERE WILL YOUR STORY GO?</span><span>选择你的下一步</span></div>
    <div className="lobby-cards"><button type="button" className="entry-card entry-card--start" aria-label="开始游戏，创建或加入一局血染钟楼对局" onClick={() => onNavigate('identity')}><span className="entry-card__number">01</span><div className="entry-card__icon"><VenetianMask size={50} strokeWidth={1.15} /></div><span className="entry-card__kicker">GATHER AROUND</span><h2>开始游戏</h2><p>创建或加入一局血染钟楼对局</p><span className="entry-card__footer">故事即将开场<ArrowRight size={20} /></span></button>
      <button type="button" className="entry-card" aria-label="自定义剧本，用配套角色技能自定义可用剧本" onClick={() => notify('功能开发中，敬请期待')}><span className="entry-card__number">02</span><div className="entry-card__icon"><BookOpen size={47} strokeWidth={1.15} /><Feather className="entry-card__accent" size={25} /></div><span className="entry-card__kicker">WRITE THE UNKNOWN</span><h2>自定义剧本</h2><p>用配套角色技能自定义可用剧本</p><span className="entry-card__footer">即将开放<ArrowRight size={20} /></span></button>
      <button type="button" className="entry-card" aria-label="钟楼 Wiki，查询角色技能与游戏规则百科" onClick={() => notify('功能开发中，敬请期待')}><span className="entry-card__number">03</span><div className="entry-card__icon"><Search size={47} strokeWidth={1.15} /><Sparkles className="entry-card__accent" size={23} /></div><span className="entry-card__kicker">KNOW THE TOWN</span><h2>钟楼 Wiki</h2><p>查询角色技能与游戏规则百科</p><span className="entry-card__footer">即将开放<ArrowRight size={20} /></span></button></div>
    <section className="quick-experience"><div><span className="eyebrow">TAKE A LOOK INSIDE</span><h2>第一次来到钟楼？</h2><p>跟随一局示例，看看夜晚与白天如何流转。</p></div><div className="quick-experience__actions"><button type="button" className="button button--ghost" onClick={() => onPreview('storyteller', 'night')}><Moon size={17} />体验说书人 · 首夜<ArrowRight size={15} /></button><button type="button" className="button button--ghost" onClick={() => onPreview('player', 'day')}><Sun size={17} />体验玩家 · 白天<ArrowRight size={15} /></button></div></section>
    <footer className="lobby-footer"><span>The TickTale</span><p>本地演示 · 一切故事，始于信任。</p><span>v0.1</span></footer>
  </main>;
}
function ClockIcon() { return <Moon size={23} className="gold" />; }
export function IdentityPage({ onNavigate }: { onNavigate: (page: AccountPage) => void }) {
  return <main className="account-main identity-page"><button type="button" className="back-link" onClick={() => onNavigate('lobby')}><ArrowLeft size={16} />返回大厅</button><div className="center-heading"><span className="eyebrow">CHOOSE YOUR PART</span><h1>今夜，你将以何种身份入座？</h1><p>无论书写故事，还是置身其中，都有属于你的舞台。</p></div><div className="identity-cards"><button type="button" className="identity-card identity-card--storyteller" onClick={() => onNavigate('create')} aria-label="选择说书人，创建房间主持游戏"><div className="identity-card__art"><BookOpen size={83} strokeWidth={.85} /><span className="identity-orbit" /></div><span className="eyebrow">THE STORYTELLER</span><h2>说书人</h2><p>创建房间，主持一局游戏</p><ul><li>掌管魔典与角色分配</li><li>引导每一个夜晚与白天</li><li>为小镇编织一场精彩故事</li></ul><span className="identity-card__action">执笔这个故事<ArrowRight size={20} /></span></button><button type="button" className="identity-card identity-card--player" onClick={() => onNavigate('join')} aria-label="选择玩家，加入已有房间参与游戏"><div className="identity-card__art"><VenetianMask size={83} strokeWidth={.85} /><span className="identity-orbit" /></div><span className="eyebrow">THE TOWNSFOLK</span><h2>玩家</h2><p>加入已有房间，参与游戏</p><ul><li>扮演属于你的秘密角色</li><li>在对话与推理中追寻真相</li><li>和你的阵营一起走向胜利</li></ul><span className="identity-card__action">走入这座小镇<ArrowRight size={20} /></span></button></div><p className="identity-note"><ShieldCheck size={15} />身份可在进入房间前重新选择，点击卡片即可继续。</p></main>;
}

export function RoomForm({ creating, profile, service, onNavigate, onEnterRoom, onResume, notify }: { creating: boolean; profile: UserProfile; service: DemoTransport; onNavigate: (page: AccountPage) => void; onEnterRoom: (room: RoomEntry) => void; onResume: () => void; notify: Notify }) {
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
  useEffect(() => { if (!created || !redirectAt) return; const timer = setTimeout(() => onEnterRoom(created), Math.max(0, redirectAt - Date.now())); return () => clearTimeout(timer); }, [created, redirectAt, onEnterRoom]);
  const getError = (field: 'title' | 'code' | 'key', value: string) => field === 'title' ? validateRoomTitle(value) : field === 'code' ? validateRoomCode(value) : creating ? validateRoomKey(value) : value ? undefined : '请输入房间密钥';
  const valid = !getError(creating ? 'title' : 'code', creating ? values.title : values.code) && !getError('key', values.key);
  const change = (field: 'title' | 'code' | 'key', value: string) => { setValues(current => ({ ...current, [field]: value })); setErrors(current => ({ ...current, [field]: undefined })); setGlobalError(''); setHasActive(false); };
  async function submit(event: FormEvent) {
    event.preventDefault(); if (!valid || busy || remaining) return;
    setBusy(true); setGlobalError('');
    try {
      await new Promise(resolve => setTimeout(resolve, 300));
      const room = creating ? await service.createRoom(profile, values.title, values.key) : await service.joinRoom(profile, values.code, values.key);
      notify(creating ? '房间创建成功！' : '加入房间成功！', 'success');
      setValues(current => ({ ...current, key: '' }));
      if (creating) { setCreated(room); setRedirectAt(Date.now() + 5000); } else onEnterRoom(room);
    } catch (error) {
      const failure = error instanceof FlowError ? error : new FlowError('network', '网络异常，请检查网络后重试');
      if (failure.field) setErrors(current => ({ ...current, [failure.field!]: failure.message })); else { setGlobalError(failure.message); notify(failure.message, 'error'); }
      if (!creating) { const next = joinFailureState(failure.code, values); setValues(current => ({ ...current, code: next.code, key: next.key })); if (next.focus) requestAnimationFrame(() => document.getElementById(`room-${next.focus}`)?.focus()); }
      if (failure.code === 'join-cooldown') setCooldown({ code: values.code, until: failure.retryAt ?? Date.now() + 60_000 });
      if (failure.code === 'active-room') setHasActive(true);
    } finally { setBusy(false); }
  }
  return <main className="account-main room-entry-page"><button type="button" className="back-link" onClick={() => onNavigate('identity')}><ArrowLeft size={16} />返回身份选择</button><div className="room-entry-layout"><div className="room-entry-copy"><span className="eyebrow">{creating ? 'SET THE SCENE' : 'YOUR SEAT AWAITS'}</span><h1>{creating ? '拉开今夜的帷幕。' : '有人在钟楼等你。'}</h1><p>{creating ? '为你的故事起一个名字，把密钥交给同伴。其余的，留给今夜。' : '向说书人获取六位房间 ID 与房间密钥，穿过小镇的门，找到你的座位。'}</p><div className="room-entry-emblem">{creating ? <BookOpen size={115} strokeWidth={.75} /> : <DoorOpen size={115} strokeWidth={.75} />}</div><ol className="entry-steps"><li className="is-complete"><Check size={14} /><span>选择身份</span></li><li className="is-current"><span>2</span><span>{creating ? '创建房间' : '加入房间'}</span></li><li><span>3</span><span>准备开始</span></li></ol></div><section className="room-entry-form panel"><div className="room-entry-form__header">{creating ? <BookOpen size={25} /> : <Users size={25} />}<div><h2>{creating ? '创建房间' : '加入房间'}</h2><p>{creating ? '你将以说书人身份进入' : '你将以玩家身份进入'}</p></div></div><form className="form-grid" onSubmit={submit} noValidate>
    {creating ? <Field label="房间名称" error={errors.title} hint="1–20 个字符，给今夜一个特别的名字"><input name="title" value={values.title} maxLength={20} placeholder="例如：鸦影镇 · 今夜无眠" onChange={event => change('title', event.target.value)} onBlur={() => setErrors(current => ({ ...current, title: getError('title', values.title) }))} autoFocus /></Field> : <Field label="房间 ID" error={errors.code} hint="说书人提供的 6 位数字"><input id="room-code" name="code" value={values.code} maxLength={6} inputMode="numeric" autoComplete="off" placeholder="输入 6 位房间 ID" onChange={event => change('code', event.target.value)} onBlur={() => setErrors(current => ({ ...current, code: getError('code', values.code) }))} autoFocus /></Field>}
    <Field label="房间密钥" error={errors.key} hint={creating ? '4–16 位字母、数字或常用符号' : '仅向说书人和本局同伴索取密钥'}><PasswordInput id="room-key" name="key" value={values.key} autoComplete="off" maxLength={creating ? 16 : undefined} placeholder={creating ? '设置房间密钥' : '输入房间密钥'} onChange={event => change('key', event.target.value)} onBlur={() => setErrors(current => ({ ...current, key: getError('key', values.key) }))} /></Field>
    {globalError && <p className="inline-error" role="alert">{globalError}</p>}{hasActive && <button type="button" className="text-button" onClick={onResume}>前往已有房间<ArrowRight size={15} /></button>}
    <button type="submit" className="button button--primary button--wide" disabled={!valid || busy || remaining > 0}>{busy ? <LoaderCircle className="spin" size={17} /> : <KeyRound size={17} />}{remaining ? `${remaining} 秒后重试` : busy ? (creating ? '正在创建…' : '正在加入…') : creating ? '创建房间' : '加入房间'}{!busy && !remaining && <ArrowRight size={17} />}</button></form>
    {!creating && <div className="demo-room-hint"><span>想先试一试？</span><p>演示房间 <strong>{DEMO_ROOM.id}</strong> · 密钥 <strong>{DEMO_ROOM.key}</strong></p><button className="text-button" type="button" onClick={() => { setValues({ title: '', code: DEMO_ROOM.id, key: DEMO_ROOM.key }); setErrors({}); setGlobalError(''); }}>填入演示房间<ArrowRight size={14} /></button></div>}<p className="room-form-note"><ShieldCheck size={15} />本地演示房间，仅在当前标签页中生效。</p></section></div>
    {created && <Modal title="房间创建成功！" onClose={() => onEnterRoom(created)} dismissible={false} footer={<button type="button" className="button button--primary" onClick={() => onEnterRoom(created)}>立即进入准备阶段<ArrowRight size={16} /></button>}><p className="muted">把房间 ID 和你设置的密钥分享给同伴。</p><div className="created-room-code"><span>房间 ID</span><strong>{created.id}</strong><button className="button button--secondary" type="button" onClick={async () => { try { await navigator.clipboard.writeText(created.id); setCopied(true); notify('已复制', 'success'); } catch { notify('复制失败，请手动选择房间 ID 复制', 'error'); } }}>{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? '已复制' : '复制房间 ID'}</button></div><p className="muted">{redirectRemaining} 秒后自动进入房间准备阶段。</p></Modal>}
  </main>;
}
