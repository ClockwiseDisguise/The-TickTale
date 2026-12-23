// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AuthForm } from '../../src/features/account/AuthForms';
import { RoomForm } from '../../src/features/lobby/LobbyPages';
import { profile } from '../fixtures/snapshots';
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
const response=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status});
it('refreshes consumed captcha after an error and submits the newly shown challenge',async()=>{let challenge=0;const login=vi.fn();const fetcher=vi.fn(async(path:string,init?:RequestInit)=>{if(path==='/api/config')return response({admissionPlugins:[]});if(path==='/api/auth/captcha')return response({id:`challenge-${++challenge}`,image:'data:image/svg+xml;base64,PHN2Zy8+',expiresAt:Date.now()+60000});if(path==='/api/auth/login'){login(JSON.parse(String(init?.body)));return response({error:{code:'invalid-captcha',message:'验证码错误，请刷新'}},400);}throw new Error(path);});vi.stubGlobal('fetch',fetcher);render(<AuthForm registration={false} onLogin={()=>{}} onNavigate={()=>{}} notify={()=>{}}/>);await screen.findByRole('img',{name:'登录验证码'});fireEvent.click(screen.getByRole('button',{name:'刷新验证码'}));await waitFor(()=>expect(challenge).toBe(2));fireEvent.change(screen.getByLabelText('用户名'),{target:{value:'traveler'}});fireEvent.change(screen.getByLabelText('密码'),{target:{value:'explicit password'}});fireEvent.change(screen.getByLabelText('验证码'),{target:{value:'ABCD'}});fireEvent.click(screen.getByRole('button',{name:'登录钟楼'}));await screen.findByRole('alert');expect(login).toHaveBeenCalledWith(expect.objectContaining({captchaId:'challenge-2',captcha:'ABCD'}));await waitFor(()=>expect(challenge).toBe(3));expect((screen.getByLabelText('验证码') as HTMLInputElement).value).toBe('');});
const ustc = { id: 'ustc-qq-proof', title: 'USTC 学号验证', fields: [{ name: 'proofCode', label: '证明码', required: true, maxLength: 10 }] };
const invitation = { id: 'invitation-code', title: '邀请码', fields: [{ name: 'code', label: '邀请码', required: true, maxLength: 64 }],
  linkParam: { param: 'code', field: 'code' } };

it('skips captcha requests and fields for registration and login while still requiring an invitation', async () => {
  const submitted: Record<string, unknown>[] = [];
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/config') return response({ admissionPlugins: [invitation], captchaEnabled: false });
    if (path === '/api/auth/register' || path === '/api/auth/login') {
      submitted.push(JSON.parse(String(init?.body)));
      if (path === '/api/auth/register') return response({ ...profile, avatar: null }, 201);
      return response({ profile: { ...profile, avatar: null }, expiresAt: Date.now() + 60000 });
    }
    throw new Error(path);
  });
  vi.stubGlobal('fetch', fetcher);
  const props = { onLogin: vi.fn(), onNavigate: vi.fn(), notify: vi.fn() };
  const view = render(<AuthForm {...props} registration />);
  const code = await screen.findByLabelText('邀请码');
  expect(screen.queryByLabelText('验证码')).toBeNull();
  for (const [name, value] of [['输入用户名', 'traveler'], ['输入常用邮箱', 'traveler@qq.com'], ['希望大家如何称呼你', '旅人'],
    ['设置登录密码', 'password123'], ['再次输入密码', 'password123']]) {
    fireEvent.change(screen.getByPlaceholderText(name!), { target: { value } });
  }
  const register = screen.getByRole('button', { name: '创建账号' });
  expect(register).toHaveProperty('disabled', true);
  fireEvent.change(code, { target: { value: 'ABCDEFGHJK' } });
  fireEvent.click(register);
  await waitFor(() => expect(props.onNavigate).toHaveBeenCalledWith('login'));
  view.rerender(<AuthForm {...props} registration={false} />);
  expect(screen.queryByLabelText('验证码')).toBeNull();
  fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'password123' } });
  fireEvent.click(screen.getByRole('button', { name: '登录钟楼' }));
  await waitFor(() => expect(props.onLogin).toHaveBeenCalled());
  expect(submitted[0]).toMatchObject({ admission: { pluginId: 'invitation-code', credentials: { code: 'ABCDEFGHJK' } } });
  expect(submitted[1]).toMatchObject({ username: 'traveler', password: 'password123' });
  for (const body of submitted) {
    expect(body).not.toHaveProperty('captchaId');
    expect(body).not.toHaveProperty('captcha');
  }
  expect(fetcher.mock.calls.some(([path]) => path === '/api/auth/captcha')).toBe(false);
});

it('loads a challenge without clearing credentials when an administrator re-enables captcha mid-login', async () => {
  let enabled = false;
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/config') return response({ admissionPlugins: [invitation], captchaEnabled: enabled });
    if (path === '/api/auth/login') return response({ error: { code: 'captcha-invalid', message: '请输入验证码' } }, 400);
    if (path === '/api/auth/captcha') return response({ id: 'challenge', image: 'data:image/svg+xml;base64,PHN2Zy8+', expiresAt: Date.now() + 60000 });
    throw new Error(path);
  }));
  render(<AuthForm registration={false} onLogin={vi.fn()} onNavigate={vi.fn()} notify={vi.fn()} />);
  await screen.findByRole('button', { name: '立即注册' });
  expect(screen.queryByLabelText('验证码')).toBeNull();
  enabled = true;
  fireEvent.change(screen.getByLabelText('用户名'), { target: { value: 'traveler' } });
  fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'password123' } });
  fireEvent.click(screen.getByRole('button', { name: '登录钟楼' }));
  await screen.findByAltText('登录验证码');
  expect(screen.getByLabelText('密码')).toHaveProperty('value', 'password123');
  expect(screen.getByRole('button', { name: '登录钟楼' })).toHaveProperty('disabled', true);
});

it('lets the user pick an admission method when several are enabled, then returns to login', async () => {
  const navigate = vi.fn();
  const onLogin = vi.fn();
  const register = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/config') return response({ admissionPlugins: [ustc, invitation] });
    if (path === '/api/auth/captcha') return response({ id: 'register-captcha', image: 'data:image/svg+xml;base64,PHN2Zy8+', expiresAt: Date.now() + 60000 });
    if (path === '/api/auth/register') { register(JSON.parse(String(init?.body))); return response({ ...profile, avatar: null }); }
    throw new Error(path);
  }));
  render(<AuthForm registration onLogin={onLogin} onNavigate={navigate} notify={() => {}} />);
  const switcher = await screen.findByRole('radiogroup', { name: '注册方式' });
  expect(screen.getByRole('radio', { name: 'USTC 学号验证' }).getAttribute('aria-checked')).toBe('true');
  expect(screen.getByLabelText('证明码')).toBeTruthy();
  expect(screen.queryByLabelText('邀请码')).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: '邀请码' }));
  expect(screen.getByRole('radio', { name: '邀请码' }).getAttribute('aria-checked')).toBe('true');
  expect(screen.queryByLabelText('证明码')).toBeNull();
  expect(switcher).toBeTruthy();
  for (const [name, value] of [['输入用户名', 'traveler'], ['输入常用邮箱', 'traveler@example.com'], ['希望大家如何称呼你', '旅人'],
    ['设置登录密码', 'A long password 123'], ['再次输入密码', 'A long password 123'], ['输入邀请码', 'ABCDEFGHJK']]) {
    fireEvent.change(screen.getByPlaceholderText(name!), { target: { value } });
  }
  fireEvent.change(screen.getByLabelText('验证码'), { target: { value: 'ABCD' } });
  const submit = screen.getByRole('button', { name: '创建账号' });
  await waitFor(() => expect(submit).toHaveProperty('disabled', false));
  fireEvent.click(submit);
  await waitFor(() => expect(navigate).toHaveBeenCalledWith('login'));
  expect(onLogin).not.toHaveBeenCalled();
  expect(register).toHaveBeenCalledWith(expect.objectContaining({
    admission: { pluginId: 'invitation-code', credentials: { code: 'ABCDEFGHJK' } },
    captchaId: 'register-captcha', captcha: 'ABCD', email: 'traveler@example.com',
  }));
});

it('registers with the only enabled plugin without showing a method switcher', async () => {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/config') return response({ admissionPlugins: [ustc] });
    if (path === '/api/auth/captcha') return response({ id: 'captcha', image: 'data:image/svg+xml;base64,PHN2Zy8+', expiresAt: Date.now() + 60000 });
    throw new Error(path);
  }));
  const props = { onLogin: vi.fn(), onNavigate: vi.fn(), notify: vi.fn() };
  const view = render(<AuthForm {...props} registration={false} />);
  expect(await screen.findByRole('button', { name: '立即注册' })).toBeTruthy();
  view.rerender(<AuthForm {...props} registration />);
  expect(await screen.findByLabelText('证明码')).toBeTruthy();
  expect(screen.queryByRole('radiogroup')).toBeNull();
  expect(screen.queryByText(/注册暂未开放/)).toBeNull();
  expect(screen.getByRole('button', { name: '创建账号' })).toHaveProperty('disabled', true);
});
it('requires an invitation code before registering in invite-only mode and submits it verbatim',async()=>{const register=vi.fn();vi.stubGlobal('fetch',vi.fn(async(path:string,init?:RequestInit)=>{if(path==='/api/config')return response({admissionPlugins:[{id:'invitation-code',title:'邀请码',fields:[{name:'code',label:'邀请码',required:true,maxLength:64}],linkParam:{param:'code',field:'code'}}]});if(path==='/api/auth/captcha')return response({id:'invite-captcha',image:'data:image/svg+xml;base64,PHN2Zy8+',expiresAt:Date.now()+60000});if(path==='/api/auth/register'){register(JSON.parse(String(init?.body)));return response({...profile,avatar:null});}throw new Error(path);}));render(<AuthForm registration onLogin={()=>{}} onNavigate={()=>{}} notify={()=>{}}/>);await screen.findByRole('img',{name:'登录验证码'});const invitation=screen.getByPlaceholderText('输入邀请码');for(const [name,value] of [['输入用户名','traveler'],['输入常用邮箱','traveler@example.com'],['希望大家如何称呼你','旅人'],['设置登录密码','A long password 123'],['再次输入密码','A long password 123']])fireEvent.change(screen.getByPlaceholderText(name!),{target:{value}});fireEvent.change(screen.getByLabelText('验证码'),{target:{value:'ABCD'}});await waitFor(()=>expect((screen.getByRole('button',{name:'创建账号'}) as HTMLButtonElement).disabled).toBe(true));fireEvent.change(invitation,{target:{value:'ABC2 3456-789'}});await waitFor(()=>expect((screen.getByRole('button',{name:'创建账号'}) as HTMLButtonElement).disabled).toBe(false));fireEvent.click(screen.getByRole('button',{name:'创建账号'}));await waitFor(()=>expect(register).toHaveBeenCalledWith(expect.objectContaining({admission:{pluginId:'invitation-code',credentials:{code:'ABC2 3456-789'}}})));});
it('points to the existing room when creating is blocked by the single-room limit',async()=>{const resume=vi.fn();const existing={id:'654321',title:'旧房间',viewer:'player' as const,profile,mode:'joined' as const};vi.stubGlobal('fetch',vi.fn(async(path:string)=>path==='/api/auth/me'?response({...profile,avatar:null}):response({error:{code:'active-room',message:'你已加入另一个未结束的房间，请先返回该房间'}},409)));render(<RoomForm creating profile={profile} onNavigate={()=>{}} onEnterRoom={()=>{}} onResume={resume} onRefreshActiveRoom={async()=>existing} activeRoom={existing} notify={()=>{}}/>);fireEvent.change(screen.getByPlaceholderText('例如：周五晚暗流局'),{target:{value:'新房间'}});fireEvent.click(screen.getByRole('switch',{name:'设置房间密钥'}));fireEvent.change(screen.getByPlaceholderText('设置房间密钥'),{target:{value:'secret42'}});fireEvent.click(screen.getByRole('button',{name:'创建房间'}));await screen.findByText('你已加入另一个未结束的房间，请先返回该房间');expect(screen.getByText('旧房间 · 房间 654321')).toBeTruthy();fireEvent.click(screen.getByRole('button',{name:'前往已有房间'}));expect(resume).toHaveBeenCalled();});
it('shows room-key cooldown and prevents retry until the server deadline',async()=>{vi.stubGlobal('fetch',vi.fn(async(path:string)=>path==='/api/auth/me'?response({...profile,avatar:null}):response({error:{code:'join-cooldown',message:'密钥尝试过多',retryAfterMs:42000}},429)));render(<RoomForm creating={false} profile={profile} onNavigate={()=>{}} onEnterRoom={()=>{}} onResume={()=>{}} notify={()=>{}}/>);fireEvent.change(screen.getByPlaceholderText('输入 6 位房间 ID'),{target:{value:'731204'}});fireEvent.change(screen.getByPlaceholderText('输入房间密钥'),{target:{value:'secret42'}});fireEvent.click(screen.getByRole('button',{name:'加入房间'}));await screen.findByText('密钥尝试过多');expect((screen.getByRole('button',{name:/42 秒/}) as HTMLButtonElement).disabled).toBe(true);});
