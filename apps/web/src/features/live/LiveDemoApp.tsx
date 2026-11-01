import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { liveCurrentAccountResponseSchema, liveListRoomsResponseSchema, liveLoginResponseSchema, liveRoomResponseSchema } from '@ticktale/protocol';
import type { LiveAccountProfileDto, LiveRoomSummaryDto } from '@ticktale/protocol';
import { Field } from '../../shared/ui';
import { HttpFailure, http } from './client';
import { LiveRoom } from './LiveRoom';
import '../../styles/live-demo.css';

function currentRoom() { const match = /^#demo\/room\/([^/?]+)$/.exec(location.hash); try { return match?.[1] ? decodeURIComponent(match[1]) : ''; } catch { return ''; } }
export function LiveDemoApp() {
  const [profile, setProfile] = useState<LiveAccountProfileDto | null>(null);
  const [checking, setChecking] = useState(true);
  const [roomId, setRoomId] = useState(currentRoom);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void http('/auth/me').then(data => { if (active) setProfile(liveCurrentAccountResponseSchema.parse(data)); }).catch(error => {
      if (active && (!(error instanceof HttpFailure) || error.status !== 401)) setError(error instanceof Error ? error.message : '无法连接服务器');
    }).finally(() => { if (active) setChecking(false); });
    const navigate = () => { setRoomId(currentRoom()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', navigate); window.addEventListener('popstate', navigate);
    return () => { active = false; window.removeEventListener('hashchange', navigate); window.removeEventListener('popstate', navigate); };
  }, []);
  async function logout() {
    setError('');
    try { await http('/auth/logout', {}); setProfile(null); location.hash = 'demo'; }
    catch (error) { setError(error instanceof Error ? error.message : '登出失败，请重试。'); }
  }
  return <div className={`live-app${roomId && profile ? ' live-app--room' : ' account-shell'}`}>
    <header className="app-header"><a className="brand" href="#demo" aria-label="The TickTale，在线大厅"><img src="/icon.webp" width="32" height="32" alt="" /><span className="brand__wordmark">The TickTale</span><span className="brand__divider" /><span className="brand__subtitle">五人联机</span></a><div className="live-header-actions">{profile && <><span title={profile.username}>{profile.displayName}</span><button className="button button--ghost" onClick={() => void logout()}>登出</button></>}<a href="#lobby" className="text-button">本地演示</a></div></header>
    {error && <p className="live-global-error inline-error" role="alert">{error}</p>}
    {checking ? <main className="account-main"><p role="status">正在恢复登录…</p></main> : !profile ? <LiveAuth initialError={error} onLogin={setProfile} /> : roomId ? <LiveRoom key={`${profile.id}:${roomId}`} roomId={roomId} profile={profile} onLobby={() => { location.hash = 'demo'; }} /> : <LiveLobby profile={profile} onOpen={id => { location.hash = `demo/room/${encodeURIComponent(id)}`; }} />}
  </div>;
}

function LiveAuth({ onLogin, initialError }: { onLogin(profile: LiveAccountProfileDto): void; initialError: string }) {
  const [register, setRegister] = useState(false);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError);
  async function submit(event: FormEvent) {
    event.preventDefault(); if (busy) return;
    if (register && (!/^[a-z][a-z0-9_]{2,31}$/i.test(username.trim()) || [...password].length < 15 || [...password].length > 128)) { setError('用户名需为字母开头的 3–32 位字母、数字或下划线；密码需为 15–128 个字符。'); return; }
    setBusy(true); setError('');
    try {
      if (register) await http('/auth/register', { username: username.trim(), email: email.trim(), displayName: displayName.trim(), password });
      const response = liveLoginResponseSchema.parse(await http('/auth/login', { username: username.trim(), password }));
      setPassword(''); onLogin(response.profile);
    } catch (error) { setError(error instanceof Error ? error.message : '登录失败，请重试。'); }
    finally { setBusy(false); }
  }
  return <main className="account-main live-auth"><section className="panel live-auth-form"><h1>{register ? '创建联机账号' : '登录五人联机'}</h1><p className="muted">说书人与五名玩家分别登录自己的账号，进入同一房间。</p><form className="form-grid" onSubmit={submit}>
    <Field label="用户名" hint="字母开头，3–32 位字母、数字或下划线"><input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} value={username} maxLength={32} required onChange={event => setUsername(event.target.value)} disabled={busy} /></Field>
    {register && <Field label="显示名称" hint="1–24 个字符"><input name="displayName" value={displayName} maxLength={24} required onChange={event => setDisplayName(event.target.value)} disabled={busy} /></Field>}
    {register && <Field label="邮箱" hint="支持 QQ、163、Gmail、Outlook 等常用邮箱"><input name="email" type="email" autoComplete="email" value={email} maxLength={254} required onChange={event => setEmail(event.target.value)} disabled={busy} /></Field>}
    <Field label="密码" hint={register ? '15–128 个字符' : undefined}><input type="password" name="password" value={password} autoComplete={register ? 'new-password' : 'current-password'} required minLength={register ? 15 : 1} maxLength={256} onChange={event => setPassword(event.target.value)} disabled={busy} /></Field>
    {error && <p className="inline-error" role="alert">{error}</p>}<button className="button button--primary button--wide" type="submit" disabled={busy}>{busy ? '正在连接服务器…' : register ? '注册并登录' : '登录'}</button>
  </form><button className="text-button" disabled={busy} onClick={() => { setRegister(!register); setError(''); }}>{register ? '已有账号，去登录' : '没有账号，创建账号'}</button><p className="muted live-scope-note">本轮为五人联机演示。账号和对局在服务器运行期间保存。</p></section></main>;
}

function LiveLobby({ profile, onOpen }: { profile: LiveAccountProfileDto; onOpen(id: string): void }) {
  const [rooms, setRooms] = useState<LiveRoomSummaryDto[]>([]);
  const [title, setTitle] = useState('五人钟楼');
  const [joinId, setJoinId] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  async function refresh() { const data = await http('/rooms'); setRooms(liveListRoomsResponseSchema.parse(data)); }
  useEffect(() => { let active = true; void http('/rooms').then(data => { if (active) setRooms(liveListRoomsResponseSchema.parse(data)); }).catch(error => { if (active) setError(error instanceof Error ? error.message : '无法读取房间'); }); return () => { active = false; }; }, [profile.id]);
  async function create(event: FormEvent) {
    event.preventDefault(); if (busy) return;
    setBusy('create'); setError('');
    try { const room = liveRoomResponseSchema.parse(await http('/rooms', { title: title.trim(), seatCount: 5, memberLimit: 6 })); onOpen(room.id); }
    catch (error) { setError(error instanceof Error ? error.message : '创建失败'); } finally { setBusy(''); }
  }
  async function join(id: string) {
    if (busy || !id.trim()) return; setBusy(id); setError('');
    try {
      await http(`/rooms/${encodeURIComponent(id.trim())}/join`, {});
      const room = liveRoomResponseSchema.parse(await http(`/rooms/${encodeURIComponent(id.trim())}`)); onOpen(room.id);
    } catch (error) { setError(error instanceof Error ? error.message : '加入失败'); } finally { setBusy(''); }
  }
  return <main className="account-main live-lobby"><div className="section-heading"><div><h1>在线大厅</h1><p>{profile.displayName}，选择主持故事或加入同伴。</p></div><button className="button button--secondary" disabled={!!busy} onClick={() => { setBusy('refresh'); setError(''); void refresh().catch(error => setError(error instanceof Error ? error.message : '刷新失败')).finally(() => setBusy('')); }}>刷新房间</button></div>
    {error && <p className="inline-error" role="alert">{error}</p>}<div className="live-lobby-forms"><section className="panel"><h2>创建房间 · 说书人</h2><form className="form-grid" onSubmit={create}><Field label="房间名称"><input value={title} name="title" maxLength={64} required disabled={!!busy} onChange={event => setTitle(event.target.value)} /></Field><button type="submit" className="button button--primary" disabled={!!busy || !title.trim()}>{busy === 'create' ? '正在创建…' : '创建五人房间'}</button></form></section><section className="panel"><h2>加入房间 · 玩家</h2><form className="form-grid" onSubmit={event => { event.preventDefault(); void join(joinId); }}><Field label="房间 ID" hint="向说书人获取完整房间 ID"><input value={joinId} name="roomId" required disabled={!!busy} onChange={event => setJoinId(event.target.value)} /></Field><button type="submit" className="button button--primary" disabled={!!busy || !joinId.trim()}>{busy === joinId ? '正在加入…' : '加入房间'}</button></form></section></div>
    <section className="panel live-room-list"><h2>可加入的房间</h2>{rooms.length ? <ul>{rooms.map(room => <li key={room.id}><div><strong>{room.title}</strong><p className="muted">{room.id} · {room.occupiedSeats}/{room.seatCount} 已落座 · {room.memberCount}/{room.memberLimit} 成员</p></div><button className="button button--secondary" disabled={!!busy} onClick={() => void join(room.id)}>进入房间</button></li>)}</ul> : <p className="muted">还没有房间。由说书人创建后，让同伴在这里加入。</p>}</section>
  </main>;
}
