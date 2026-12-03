// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { RoomEntry } from '../../src/shared/types';
import { ACTIVE_ROOM_KEY } from '../../src/shared/types';
import { SESSION_KEY } from '../../src/shared/session';
import { App } from '../../src/app/App';

vi.mock('../../src/features/game/GameRoom', () => ({ GameRoom: ({ room, onLeave, onRemoved }: { room: RoomEntry; onLeave: () => void; onRemoved: (reason: 'kicked' | 'closed') => void }) => <main><h1>原对局页面 · {room.viewer}</h1><button onClick={onLeave}>返回大厅</button><button onClick={() => onRemoved('kicked')}>成员移除事件</button><button onClick={() => onRemoved('closed')}>房间解散事件</button></main> }));
const profile = { id: 'demo-player2', username: 'player2', email: 'player2@demo.invalid', displayName: '玩家2', avatar: null, createdAt: 1, recordsVisibility: 'public', role: 'user', tutorialSeen: true };
const room = {
  id: '123456', title: '原界面联机', status: 'lobby', hostId: 'demo-traveler', storyteller: { kind: 'human', accountId: 'demo-traveler' },
  seatCount: 5, memberLimit: 12, spectatorVisibility: 'public', version: 1, createdAt: 1, updatedAt: 1,
  members: [{ accountId: 'demo-traveler', displayName: '旅人', seat: null, joinedAt: 1 }, { accountId: profile.id, displayName: profile.displayName, seat: 2, joinedAt: 1 }],
};
beforeEach(() => {
  sessionStorage.clear(); history.replaceState({}, '', '#login');
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('BroadcastChannel', undefined);
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); sessionStorage.clear(); history.replaceState({}, '', '/'); });

it('uses captcha login, closed registration and room keys in the original account layout', async () => {
 const storage = new Map<string, string>();
 vi.stubGlobal('localStorage', {
   getItem: (key: string) => storage.get(key) ?? null,
   setItem: (key: string, value: string) => { storage.set(key, value); },
 });
 let authenticated=false;
 const fetcher=vi.fn(async(path:string,init?:RequestInit)=>{
  if(path==='/api/config') return new Response(JSON.stringify({registrationMode:'disabled'}));
  if(path==='/api/auth/captcha') return new Response(JSON.stringify({id:'challenge',image:'data:image/svg+xml;base64,PHN2Zy8+',expiresAt:Date.now()+60000}));
  if(path==='/api/auth/me') return authenticated?new Response(JSON.stringify(profile)):new Response(JSON.stringify({error:{code:'unauthenticated',message:'请登录'}}),{status:401});
  if(path==='/api/auth/login'){expect(JSON.parse(String(init?.body))).toMatchObject({username:'player2',password:'explicit password',captchaId:'challenge',captcha:'ABCD',browserId:expect.any(String)});authenticated=true;return new Response(JSON.stringify({profile,expiresAt:Date.now()+60000}));}
  if(path==='/api/rooms/123456/join'){expect(JSON.parse(String(init?.body))).toEqual({roomKey:'secret42'});return new Response(JSON.stringify(room));}
  if(path==='/api/rooms/123456')return new Response(JSON.stringify(room));throw new Error(path);
 });vi.stubGlobal('fetch',fetcher);render(<App/>);
 await screen.findByRole('heading',{name:'欢迎回到钟楼'}, { timeout: 5000 });expect(document.querySelector('.auth-illustration')).toBeTruthy();expect(screen.queryByText('立即注册')).toBeNull();expect(screen.getByText(/注册暂未开放/)).toBeTruthy();
 // Loading the challenge clears its input; fill only after the challenge is ready.
 await screen.findByRole('img', { name: '登录验证码' });
 fireEvent.change(screen.getByLabelText(/^用户名/),{target:{value:'player2'}});fireEvent.change(screen.getByLabelText(/^密码/),{target:{value:'explicit password'}});fireEvent.change(screen.getByLabelText('验证码'),{target:{value:'ABCD'}});fireEvent.click(screen.getByRole('button',{name:'登录钟楼'}));
 await screen.findByText('欢迎回来，玩家2', undefined, { timeout: 5000 });fireEvent.click(screen.getByRole('button',{name:/开始游戏/}));fireEvent.click(screen.getByRole('button',{name:'加入房间'}));
 fireEvent.change(screen.getByPlaceholderText('输入 6 位房间 ID'),{target:{value:'123456'}});fireEvent.change(screen.getByLabelText(/^房间密钥/),{target:{value:'secret42'}});fireEvent.click(screen.getByRole('button',{name:'加入房间'}));await screen.findByRole('heading',{name:'原对局页面 · player'});
 expect(JSON.parse(sessionStorage.getItem(ACTIVE_ROOM_KEY)!)).not.toHaveProperty('roomKey');fireEvent.click(screen.getByRole('button',{name:'返回大厅'}));await screen.findByRole('button',{name:'返回房间'});
}, 15_000);

it('restores the active room from the server on a device without a local room cache', async () => {
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ profile }));
  history.replaceState({}, '', '#lobby');
  const fetcher = vi.fn(async (path: string) => {
    if (path === '/api/auth/me') return new Response(JSON.stringify(profile));
    if (path === '/api/rooms/mine') return new Response(JSON.stringify({ activeRoom: room }));
    throw new Error(`Unexpected endpoint ${path}`);
  });
  vi.stubGlobal('fetch', fetcher);
  render(<App />);
  await screen.findByRole('button', { name: '返回房间' }, { timeout: 5000 });
  expect(screen.getByText('原界面联机 · 房间 123456')).toBeTruthy();
  expect(sessionStorage.getItem(ACTIVE_ROOM_KEY)).toContain('123456');
});

it('returns to login with a visible notice when the next request finds the account session replaced', async () => {
  let replaced = false;
  const fetcher = vi.fn(async (path: string) => {
    if (path === '/api/config') return new Response(JSON.stringify({registrationMode:'disabled'}));
    if (path === '/api/auth/captcha') return new Response(JSON.stringify({id:'captcha',image:'data:image/svg+xml;base64,PHN2Zy8+',expiresAt:Date.now()+60000}));
    if (path === '/api/auth/login') return new Response(JSON.stringify({ profile, expiresAt: Date.now()+60000 }));
    if (path === '/api/auth/me') {
      if (replaced) {
        return new Response(JSON.stringify({ error: { code: 'session-replaced', message: '账号已在其他地方登录，请重新登录' } }), { status: 401 });
      }
      return new Response(JSON.stringify(profile));
    }
    throw new Error(`Unexpected endpoint ${path}`);
  });
  vi.stubGlobal('fetch', fetcher);
  render(<App />);
  await screen.findByText('欢迎回来，玩家2');
  fireEvent.click(screen.getByRole('button', { name: /开始游戏/ }));
  fireEvent.click(await screen.findByRole('button', { name: '加入房间' }));
  fireEvent.change(await screen.findByPlaceholderText('输入 6 位房间 ID'), { target: { value: '123456' } });
  fireEvent.change(screen.getByLabelText(/^房间密钥/), { target: { value: 'secret42' } });
  // Expire the session for the join submission, after navigation has finished validating it.
  replaced = true;
  fireEvent.click(screen.getByRole('button', { name: '加入房间' }));
  await screen.findByRole('heading', { name: '欢迎回到钟楼' });
  expect(screen.getByRole('alert').textContent).toContain('账号已在其他地方登录');
  expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
});

it('validates the Cookie before restoring a remote room and never trusts a cached storyteller claim', async () => {
  const cachedProfile = { ...profile, email: '', avatar: undefined };
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ profile: cachedProfile }));
  sessionStorage.setItem(ACTIVE_ROOM_KEY, JSON.stringify({ id: room.id, title: room.title, viewer: 'storyteller', profile: cachedProfile, mode: 'joined' }));
  history.replaceState({}, '', '#room/123456');
  const fetcher = vi.fn(async (path: string) => {
    if (path === '/api/auth/me') return new Response(JSON.stringify(profile));
    if (path === '/api/rooms/123456') return new Response(JSON.stringify(room));
    throw new Error(`Unexpected endpoint ${path}`);
  });
  vi.stubGlobal('fetch', fetcher);
  render(<App />);
  expect(screen.queryByRole('heading', { name: /原对局页面/ })).toBeNull();
  await screen.findByRole('heading', { name: '原对局页面 · player' });
  // 房间视图不含顶栏，恢复流程只应有会话校验与房间读取，不夹带其他请求。
  expect(fetcher.mock.calls.map(call => String(call[0]))).toEqual(['/api/auth/me', '/api/rooms/123456']);
});

it('shows the original recovery gate when the saved room is no longer available', async () => {
  const cachedProfile = { ...profile, email: '', avatar: undefined };
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ profile: cachedProfile }));
  sessionStorage.setItem(ACTIVE_ROOM_KEY, JSON.stringify({ id: room.id, title: room.title, viewer: 'storyteller', profile: cachedProfile, mode: 'joined' }));
  history.replaceState({}, '', '#room/123456');
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/auth/me') return new Response(JSON.stringify(profile));
    return new Response(JSON.stringify({ error: { code: 'room-closed', message: '房间已关闭' } }), { status: 403 });
  }));
  render(<App />);
  await waitFor(() => expect(screen.getByRole('heading', { name: '这场故事已经结束' })).toBeTruthy());
  expect(screen.queryByRole('heading', { name: /原对局页面/ })).toBeNull();
});

it('returns to login when restoring a room finds the session no longer valid', async () => {
  const cachedProfile = { ...profile, email: '', avatar: undefined };
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ profile: cachedProfile }));
  sessionStorage.setItem(ACTIVE_ROOM_KEY, JSON.stringify({ id: room.id, title: room.title, viewer: 'storyteller', profile: cachedProfile, mode: 'joined' }));
  history.replaceState({}, '', '#room/123456');
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/config') return new Response(JSON.stringify({ registrationMode: 'disabled' }));
    if (path === '/api/auth/captcha') return new Response(JSON.stringify({ id: 'captcha', image: 'data:image/svg+xml;base64,PHN2Zy8+', expiresAt: Date.now() + 60000 }));
    return new Response(JSON.stringify({ error: { code: 'unauthenticated', message: '请重新登录' } }), { status: 401 });
  }));
  render(<App />);
  await screen.findByRole('heading', { name: '欢迎回到钟楼' });
  expect(screen.getByRole('alert').textContent).toContain('登录已失效');
  expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
});

it('shows a read-only profile, edits the nickname from settings, and loads history/statistics', async () => {
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/config') return new Response(JSON.stringify({registrationMode:'disabled'}));
    if (path === '/api/auth/captcha') return new Response(JSON.stringify({id:'captcha',image:'data:image/svg+xml;base64,PHN2Zy8+',expiresAt:Date.now()+60000}));
    if (path === '/api/auth/login') return new Response(JSON.stringify({ profile, expiresAt: Date.now()+60000 }));
    if (path === '/api/auth/me') return new Response(JSON.stringify(profile));
    if (path.split('?')[0] === '/api/games') return Response.json({ items: [], nextCursor: null });
    if (path === `/api/accounts/${profile.id}/stats`) return Response.json({ total: { games: 0, wins: 0 }, byAlignment: { good: { games: 0, wins: 0 }, evil: { games: 0, wins: 0 } }, byRole: [] });
    if (path === '/api/avatar-frames') return Response.json({ frames: [] });
    if (path === '/api/bubble-themes') return Response.json({ themes: [] });
    if (path === '/api/ai-presets') return Response.json({ presets: [] });
    if (path === '/api/accounts/me/ai-settings') return Response.json({ entries: [], updatedAt: null });
    if (path === '/api/accounts/me') {
      expect(init?.method).toBe('PATCH');
      expect(JSON.parse(String(init?.body))).toEqual({ displayName: '新玩家2' });
      return new Response(JSON.stringify({ ...profile, displayName: '新玩家2' }));
    }
    throw new Error(`Unexpected endpoint ${path}`);
  });
  vi.stubGlobal('fetch', fetcher);
  render(<App />);
  await screen.findByText('欢迎回来，玩家2');
  fireEvent.click(screen.getByRole('button', { name: '玩家2，个人菜单' }));
  fireEvent.click(screen.getByRole('button', { name: '个人主页' }));

  await screen.findByRole('heading', { name: '个人主页' });
  expect(await screen.findByText('p***@demo.invalid')).toBeTruthy();
  expect((await screen.findAllByText('player2')).length).toBeGreaterThan(0);
  expect((await screen.findAllByText('玩家2')).length).toBeGreaterThan(0);
  expect(screen.queryByRole('button', { name: '编辑昵称' })).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: /前往设置/ }));
  await screen.findByRole('heading', { name: '设置' });
  fireEvent.click(screen.getByRole('tab', { name: '账号' }));
  fireEvent.click(screen.getByRole('button', { name: '编辑昵称' }));
  fireEvent.change(screen.getByLabelText('新昵称'), { target: { value: '新玩家2' } });
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(screen.getAllByText('新玩家2').length).toBeGreaterThan(0));

  fireEvent.click(screen.getByRole('button', { name: '新玩家2，个人菜单' }));
  fireEvent.click(screen.getByRole('button', { name: '个人主页' }));
  fireEvent.click(screen.getByRole('tab', { name: '我的对局' }));
  expect(await screen.findByText('还没有对局记录')).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: '胜率统计' }));
  expect(await screen.findByText('还没有胜率统计')).toBeTruthy();
  expect(screen.getByText('总对局数')).toBeTruthy();
});

it('returns removed members to the lobby and explains why',async()=>{
 const cachedProfile={...profile,avatar:undefined};sessionStorage.setItem(SESSION_KEY,JSON.stringify({profile:cachedProfile}));sessionStorage.setItem(ACTIVE_ROOM_KEY,JSON.stringify({id:room.id,title:room.title,viewer:'player',profile:cachedProfile,mode:'joined'}));history.replaceState({},'','#room/123456');
 vi.stubGlobal('fetch',vi.fn(async(path:string)=>{if(path==='/api/auth/me')return new Response(JSON.stringify(profile));if(path==='/api/config')return new Response(JSON.stringify({registrationMode:'disabled'}));if(path==='/api/rooms/123456')return new Response(JSON.stringify(room));throw new Error(path);}));
 render(<App/>);await screen.findByRole('heading',{name:'原对局页面 · player'});fireEvent.click(screen.getByRole('button',{name:'成员移除事件'}));await screen.findByText('欢迎回来，玩家2');
 expect(screen.getByRole('heading',{name:'你已被移出房间'})).toBeTruthy();
 expect(screen.getByText('房主已将你移出房间。你可以在大厅加入或创建其他房间。')).toBeTruthy();
 expect(sessionStorage.getItem(ACTIVE_ROOM_KEY)).toBeNull();expect(JSON.parse(sessionStorage.getItem(SESSION_KEY)!).profile.id).toBe(profile.id);expect(screen.queryByRole('button',{name:'返回房间'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'知道了'}));expect(screen.queryByRole('heading',{name:'你已被移出房间'})).toBeNull();
});

it('tells members when the host dissolves the room',async()=>{
 const cachedProfile={...profile,avatar:undefined};sessionStorage.setItem(SESSION_KEY,JSON.stringify({profile:cachedProfile}));sessionStorage.setItem(ACTIVE_ROOM_KEY,JSON.stringify({id:room.id,title:room.title,viewer:'player',profile:cachedProfile,mode:'joined'}));history.replaceState({},'','#room/123456');
 vi.stubGlobal('fetch',vi.fn(async(path:string)=>{if(path==='/api/auth/me')return new Response(JSON.stringify(profile));if(path==='/api/config')return new Response(JSON.stringify({registrationMode:'disabled'}));if(path==='/api/rooms/123456')return new Response(JSON.stringify(room));throw new Error(path);}));
 render(<App/>);await screen.findByRole('heading',{name:'原对局页面 · player'});fireEvent.click(screen.getByRole('button',{name:'房间解散事件'}));await screen.findByText('欢迎回来，玩家2');
 expect(screen.getByRole('heading',{name:'房间已解散'})).toBeTruthy();
 expect(screen.getByText('房主已解散房间，所有成员已回到大厅。你可以创建或加入新的房间。')).toBeTruthy();
 expect(sessionStorage.getItem(ACTIVE_ROOM_KEY)).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'知道了'}));expect(screen.queryByRole('heading',{name:'房间已解散'})).toBeNull();
});
