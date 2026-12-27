// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { CustomScriptDto } from '@ticktale/protocol';
import { mockDialogMethods } from '../fixtures/dialog';
import { ScriptWorkshopPage } from '../../src/features/scripts/ScriptWorkshopPage';
import { unavailableRoles, workshopRole } from '../../src/features/scripts/roles';
import { clearRemarks, setRemarkInStore } from '../../src/features/friends/remarkStore';
import { clearToasts } from '../../src/shared/ui/useToast';

const script = (over: Partial<CustomScriptDto> = {}): CustomScriptDto => ({
  id: 'script-1', name: '鸦影镇', roles: ['imp', 'poisoner', 'chef', 'empath', 'soldier', 'scarlet-woman'],
  minPlayers: 5, maxPlayers: 15, creatorId: 'p1', creatorDisplayName: '夜行客', refCount: 1, derivedFromId: null,
  createdAt: 1, updatedAt: 1, held: true, ...over,
});
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const notFound = () => json({ error: { code: 'script-not-found', message: '剧本不存在' } }, 404);
let scripts: CustomScriptDto[];
let calls: { path: string; method: string; body: unknown }[];
beforeEach(() => {
  scripts = []; calls = [];
  mockDialogMethods();
  vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ path, method, body });
    if (path.startsWith('/api/scripts?') && method === 'GET') return json({ items: scripts });
    if (path === '/api/scripts' && method === 'POST') {
      const created = script({ id: `script-new-${calls.length}`, ...(body as Partial<CustomScriptDto>) });
      scripts = [created, ...scripts];
      return json({ script: created }, 201);
    }
    const importing = /^\/api\/scripts\/([^/]+)\/import$/.exec(path);
    if (importing && method === 'POST') {
      const target = script({ id: importing[1]!, name: '外来剧本', refCount: 3 });
      const imported = !scripts.some(item => item.id === target.id);
      if (imported) scripts = [target, ...scripts];
      return json({ script: target, imported });
    }
    const item = /^\/api\/scripts\/([^/]+)$/.exec(path);
    if (item && method === 'GET') {
      const found = scripts.find(entry => entry.id === item[1]);
      return found ? json({ script: found }) : notFound();
    }
    if (item && method === 'PATCH') {
      const current = scripts.find(entry => entry.id === item[1]);
      if (!current) return notFound();
      const forked = current.refCount > 1;
      const saved = script({ ...current, ...(body as Partial<CustomScriptDto>), id: forked ? 'script-copy' : current.id, refCount: 1, derivedFromId: forked ? current.id : current.derivedFromId });
      scripts = forked ? [saved, ...scripts.filter(entry => entry.id !== current.id)] : scripts.map(entry => (entry.id === saved.id ? saved : entry));
      return json({ script: saved });
    }
    if (item && method === 'DELETE') {
      scripts = scripts.filter(entry => entry.id !== item[1]);
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected request: ${method} ${path}`);
  }));
});
afterEach(() => { cleanup(); clearToasts(); clearRemarks(); vi.unstubAllGlobals(); });
const open = () => render(<ScriptWorkshopPage onHome={() => {}} />);
const cards = () => document.querySelectorAll('.script-card');

it('游客刷新能继续本机草稿，登录后需明确确认才复制到账号', async () => {
  localStorage.clear();
  const first = render(<ScriptWorkshopPage guest onHome={() => {}} />);
  await screen.findByText('剧本库还是空的');
  fireEvent.click(screen.getAllByRole('button', { name: '新建剧本' })[0]!);
  fireEvent.change(screen.getByLabelText(/^剧本名称/), { target: { value: '本机练习' } });
  fireEvent.click(screen.getByRole('button', { name: '士兵' }));
  first.unmount();
  const second = render(<ScriptWorkshopPage guest onHome={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }));
  expect(screen.getByLabelText(/^剧本名称/)).toHaveProperty('value', '本机练习');
  expect(screen.getByRole('button', { name: '士兵' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await screen.findByRole('region', { name: '编辑剧本' });
  fireEvent.change(screen.getByLabelText(/^剧本名称/), { target: { value: '未保存的修改' } });
  fireEvent.click(screen.getByRole('button', { name: '返回剧本库' }));
  expect(await screen.findByText('未保存的修改')).toBeTruthy();
  expect(screen.getByRole('heading', { name: '本机练习' })).toBeTruthy();
  expect(screen.queryByText('复制 id')).toBeNull();
  expect(calls).toEqual([]);
  second.unmount();
  open();
  await screen.findByText('剧本库还是空的');
  fireEvent.click(screen.getByRole('button', { name: '本机剧本库' }));
  fireEvent.click(await screen.findByRole('button', { name: '另存到账号' }));
  expect(calls.some(call => call.method === 'POST')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '确认另存' }));
  await waitFor(() => expect(scripts).toHaveLength(1));
  expect(scripts[0]?.name).toBe('本机练习');
  expect(screen.getByRole('heading', { name: '本机练习' })).toBeTruthy();
  localStorage.clear();
});

it('loads only nearby workshop icons, including after a search and in the preview', async () => {
  const targets = new Map<Element, (visible: boolean) => void>();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: (entries: Partial<IntersectionObserverEntry>[]) => void) {}
    observe(target: Element) {
      targets.set(target, isIntersecting => this.callback([{ target, isIntersecting }]));
    }
    unobserve(target: Element) { targets.delete(target); }
    disconnect() { targets.clear(); }
  });
  function reveal(container: Element) {
    act(() => {
      for (const [target, update] of targets) update(container.contains(target));
    });
  }

  scripts = [script({ roles: ['imp'] })];
  const view = open();
  fireEvent.click(await screen.findByRole('button', { name: '编辑' }));
  const soldier = screen.getByRole('button', { name: '士兵' });
  const preview = screen.getByRole('region', { name: '剧本预览' });
  reveal(soldier);
  expect(soldier.querySelector('img')?.getAttribute('src')).toBe('/char-avatar/Soldier.webp');
  expect(document.querySelectorAll('.script-role-option img')).toHaveLength(1);
  expect(preview.querySelector('img')).toBeNull();

  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '小恶魔' } });
  const imp = screen.getByRole('button', { name: '小恶魔' });
  reveal(imp);
  expect(imp.querySelector('img')?.getAttribute('src')).toBe('/char-avatar/Imp.webp');
  reveal(preview);
  expect(preview.querySelector('img')?.getAttribute('src')).toBe('/char-avatar/Imp.webp');
  fireEvent.click(screen.getByRole('button', { name: '清除搜索' }));
  expect(screen.getByRole('button', { name: '士兵' }).querySelector('img')).toBeNull();
  view.unmount();
  expect(targets.size).toBe(0);
});

it('retries a failed icon with fresh URLs, then keeps a readable fallback', async () => {
  open();
  await screen.findByText('剧本库还是空的');
  fireEvent.click(screen.getAllByRole('button', { name: '新建剧本' })[0]!);
  const icon = screen.getByRole('button', { name: '士兵' }).querySelector('.role-icon')!;
  vi.useFakeTimers();
  try {
    const urls = new Set<string>();
    for (let attempt = 0; attempt < 3; attempt++) {
      const image = icon.querySelector('img')!;
      expect(new URL(image.src).pathname).toBe('/char-avatar/Soldier.webp');
      urls.add(image.src);
      fireEvent.error(image);
      expect(icon.textContent).toBe('士');
      act(() => { vi.runOnlyPendingTimers(); });
    }
    expect(urls.size).toBe(3);
    expect(icon.querySelector('img')).toBeNull();
    expect(icon.textContent).toBe('士');
  } finally { vi.useRealTimers(); }
});

it('resolves role names and availability from the current build registry', () => {
  expect(workshopRole('scarlet-woman')).toMatchObject({ name: '红唇女郎', category: 'minion', available: true });
  expect(workshopRole('ghost-role')).toMatchObject({ name: 'ghost-role', available: false });
  expect(unavailableRoles(['imp', 'ghost-role', 'ghost-role']).map(role => role.id)).toEqual(['ghost-role']);
});

it('lists held scripts and imports by id without duplicating an existing reference', async () => {
  scripts = [script({ refCount: 2 })];
  open();
  await screen.findByText('鸦影镇');
  expect(screen.getByText('被 2 人引用')).toBeDefined();
  const input = screen.getByLabelText(/^通过 id 导入/);
  fireEvent.change(input, { target: { value: 'script-9' } });
  fireEvent.click(screen.getByRole('button', { name: '导入' }));
  await screen.findByText('外来剧本');
  expect(cards()).toHaveLength(2);
  fireEvent.change(input, { target: { value: 'script-9' } });
  fireEvent.click(screen.getByRole('button', { name: '导入' }));
  await waitFor(() => expect(calls.filter(call => call.path.endsWith('/import'))).toHaveLength(2));
  expect(cards()).toHaveLength(2);
});

it('shows the friend remark in place of the creator display name', async () => {
  setRemarkInStore('me', 'p1', '老B');
  scripts = [script(), script({ id: 'script-2', name: '外来剧本', creatorId: 'p2', creatorDisplayName: '外乡人' })];
  open();
  await screen.findByText('鸦影镇');
  expect(screen.getByText(/创建者 老B/)).toBeDefined();
  expect(screen.getByText(/创建者 外乡人/)).toBeDefined();
});

it('rejects a malformed import id before sending a request', async () => {
  open();
  await screen.findByText('剧本库还是空的');
  fireEvent.change(screen.getByLabelText(/^通过 id 导入/), { target: { value: 'not a valid id' } });
  fireEvent.click(screen.getByRole('button', { name: '导入' }));
  expect(await screen.findByText('剧本 id 只能包含字母、数字、下划线与连字符。')).toBeDefined();
  expect(calls.filter(call => call.path.includes('/import'))).toEqual([]);
});

it('saves without a name and gives an unnamed copy its own title', async () => {
  open();
  await screen.findByText('剧本库还是空的');
  fireEvent.click(screen.getAllByRole('button', { name: '新建剧本' })[0]!);
  const name = screen.getByLabelText(/^剧本名称/) as HTMLInputElement;
  const save = screen.getByRole('button', { name: '保存' }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '士兵' }));
  expect(save.disabled).toBe(false);
  fireEvent.click(save);
  await waitFor(() => expect(name.value).toBe('未命名剧本'));

  fireEvent.change(name, { target: { value: '   ' } });
  fireEvent.click(screen.getByRole('button', { name: '另存为' }));
  await waitFor(() => expect(name.value).toBe('未命名剧本 2'));
  fireEvent.click(screen.getByRole('button', { name: '返回剧本库' }));
  expect(screen.getByText('未命名剧本')).toBeDefined();
  expect(screen.getByText('未命名剧本 2')).toBeDefined();
});

it('creates a script from the editor with the selected roles', async () => {
  open();
  await screen.findByText('剧本库还是空的');
  fireEvent.click(screen.getAllByRole('button', { name: '新建剧本' })[0]!);
  fireEvent.change(screen.getByLabelText(/^剧本名称/), { target: { value: '周五夜' } });
  const imp = screen.getByRole('button', { name: '小恶魔' });
  const teller = screen.getByRole('button', { name: '占卜师' });
  fireEvent.click(imp); fireEvent.click(teller);
  expect(imp.getAttribute('aria-pressed')).toBe('true');
  expect(teller.getAttribute('aria-pressed')).toBe('true');
  const search = screen.getByRole('searchbox');
  fireEvent.change(search, { target: { value: 'prefect' } });
  fireEvent.click(screen.getByRole('button', { name: '知府' }));
  fireEvent.change(search, { target: { value: '华灯初上' } });
  fireEvent.click(screen.getByRole('button', { name: '店小二' }));
  fireEvent.change(search, { target: { value: 'mr_misfortune' } });
  fireEvent.click(screen.getByRole('button', { name: '煞星' }));
  fireEvent.change(search, { target: { value: 'dragon_li' } });
  fireEvent.click(screen.getByRole('button', { name: '狸猫' }));
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(calls.some(call => call.method === 'POST' && call.path === '/api/scripts')).toBe(true));
  const created = calls.find(call => call.method === 'POST' && call.path === '/api/scripts')!;
  expect(created.body).toMatchObject({ name: '周五夜', minPlayers: 5, maxPlayers: 15 });
  expect((created.body as { roles: string[] }).roles).toEqual(expect.arrayContaining(['imp', 'fortuneteller', 'zhifu', 'dianxiaoer', 'shaxing', 'limao']));
});

it('从剧本图进入完整编辑页，跨类型调序能撤销重做，保存顺序但只在本机记住版式', async () => {
  localStorage.clear();
  scripts = [script({ roles: ['chef', 'empath', 'imp'] })];
  open();
  const button = (name: string) => screen.getByRole('button', { name });
  fireEvent.click(await screen.findByRole('button', { name: '剧本图' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(button('角色排序'));
  fireEvent.click(button('上移小恶魔'));
  expect(button('自由混排').getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(button('撤销'));
  expect(button('按类型分组').getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(button('重做'));
  fireEvent.click(button('月夜星盘'));
  fireEvent.change(screen.getByLabelText('署名'), { target: { value: '夜行客' } });
  fireEvent.click(button('保存'));
  await waitFor(() => expect((button('保存') as HTMLButtonElement).disabled).toBe(false));
  expect(calls.find(call => call.method === 'PATCH')?.body).toEqual({
    name: '鸦影镇', roles: ['chef', 'imp', 'empath'], minPlayers: 5, maxPlayers: 15,
  });
  fireEvent.click(button('返回剧本库'));
  fireEvent.click(button('编辑'));
  expect(button('月夜星盘').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByLabelText('署名')).toHaveProperty('value', '夜行客');
  fireEvent.click(button('返回剧本库'));
  localStorage.clear();
  fireEvent.click(button('编辑'));
  expect(button('鸦影钟楼').getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(button('角色排序'));
  expect(button('自由混排').getAttribute('aria-pressed')).toBe('true');
  const order = within(screen.getByRole('list', { name: '角色顺序' })).getAllByRole('listitem');
  expect(order[1]!.textContent).toContain('小恶魔');
  localStorage.clear();
});

it('confirms the copy-on-write fork before saving a script other accounts still reference', async () => {
  scripts = [script({ refCount: 2 })];
  open();
  await screen.findByText('鸦影镇');
  fireEvent.click(screen.getByRole('button', { name: '编辑' }));
  expect(await screen.findByText(/该剧本被 2 人引用/)).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  expect(await screen.findByText('编辑将复制出新剧本，并把原剧本引用量 -1。')).toBeDefined();
  expect(calls.some(call => call.method === 'PATCH')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '确认保存' }));
  await waitFor(() => expect(calls.some(call => call.method === 'PATCH' && call.path === '/api/scripts/script-1')).toBe(true));
});

it('keeps unregistered roles visible and blocks composition hints for them', async () => {
  scripts = [script({ roles: ['imp', 'ghost-role'] })];
  open();
  await screen.findByText('鸦影镇');
  expect(screen.getByText('含当前不可用角色：ghost-role')).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: '编辑' }));
  expect(await screen.findByRole('region', { name: '当前不可用的角色' })).toBeDefined();
  const hints = screen.getByRole('region', { name: '开局提示' });
  expect(within(hints).getByText('暂不可选用')).toBeDefined();
});

it('reports a deleted source script for a derived copy', async () => {
  scripts = [script({ id: 'script-2', derivedFromId: 'script-gone' })];
  open();
  await screen.findByText('鸦影镇');
  fireEvent.click(screen.getByRole('button', { name: '编辑' }));
  expect(await screen.findByText(/原剧本已被删除（来源 id script-gone）/)).toBeDefined();
});

it('explains unreachable counts and missing role requirements without blocking saving', async () => {
  scripts = [script({ roles: ['drunk', 'imp', 'poisoner', 'scarlet-woman'], minPlayers: 5, maxPlayers: 5 })];
  open();
  await screen.findByText('鸦影镇');
  fireEvent.click(screen.getByRole('button', { name: '编辑' }));
  const hints = await screen.findByRole('region', { name: '开局提示' });
  expect(within(hints).getByText('酒鬼：选择他自以为是的镇民角色（优先不在场的镇民）')).toBeDefined();
  expect(within(hints).getAllByText(/镇民角色不足/).length).toBeGreaterThan(0);
  expect((screen.getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(false);
});

it('removes only the own reference when other accounts still hold the script', async () => {
  scripts = [script({ refCount: 2 })];
  open();
  await screen.findByText('鸦影镇');
  fireEvent.click(screen.getByRole('button', { name: '从库中移除「鸦影镇」' }));
  expect(await screen.findByText('该剧本仍被 2 人引用，只会从你的库中移除；其他引用者不受影响。')).toBeDefined();
  fireEvent.click(screen.getByRole('button', { name: '确认移除' }));
  await waitFor(() => expect(screen.queryByText('鸦影镇')).toBeNull());
  expect(calls.some(call => call.method === 'DELETE' && call.path === '/api/scripts/script-1')).toBe(true);
});
