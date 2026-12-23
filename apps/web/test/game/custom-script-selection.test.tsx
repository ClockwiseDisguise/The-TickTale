// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { CustomScriptDto, ScriptPreferences } from '@ticktale/protocol';
import { publicRoleAssetId } from '@ticktale/content/roles';
import { mockDialogMethods } from '../fixtures/dialog';
import { PublicSetupPanel } from '../../src/features/game/preparation/PublicSetupPanel';
import { SettingsPanel } from '../../src/features/game/preparation/SettingsPanel';
import { ScriptInfo } from '../../src/features/game/room/ScriptInfo';
import { hostSnapshot, playerSnapshot, roles, room } from '../fixtures/snapshots';
import { ROLES } from '../../src/shared/roles/catalog';
import { clearToasts, getToasts } from '../../src/shared/ui/useToast';

const script = (over: Partial<CustomScriptDto> = {}): CustomScriptDto => ({
  id: 'script-9', name: '鸦影镇', roles: ['imp', 'poisoner', 'washerwoman', 'librarian', 'empath'],
  minPlayers: 5, maxPlayers: 15, creatorId: 'p1', creatorDisplayName: '夜行客', refCount: 1, derivedFromId: null,
  createdAt: 1, updatedAt: 1, held: true, ...over,
});
beforeEach(mockDialogMethods);
function library(items: CustomScriptDto[], prefs?: ScriptPreferences) {
  const ids = ['tb', 'bmr', 'snv', ...items.map(item => item.id)];
  let saved = prefs ?? { favorites: ids, pinned: ids.slice(0, 6) };
  vi.stubGlobal('fetch', vi.fn(async (path: string, init: RequestInit) => {
    if (path !== '/api/scripts/preferences') return Response.json({ items });
    if (init.method === 'PUT') {
      const { previous, ...next } = JSON.parse(String(init.body));
      if (JSON.stringify(previous) !== JSON.stringify(saved)) return Response.json({}, { status: 409 });
      saved = next;
    }
    return Response.json(saved);
  }));
  return () => saved;
}
const hostPanel = (snapshot = hostSnapshot({ phase: 'setup' }), send = vi.fn(() => true)) => {
  render(<SettingsPanel snapshot={snapshot} room={room} send={send} begin={() => {}} now={0} confirm={(_title, _body, action) => action()} distribute={() => {}} />);
  return send;
};

function openPicker() {
  fireEvent.click(screen.getByRole('button', { name: '选择剧本' }));
}

function openQuickPicks() {
  openPicker();
  fireEvent.click(screen.getByRole('button', { name: '常用', expanded: false }));
}

afterEach(() => { cleanup(); clearToasts(); vi.unstubAllGlobals(); });

it('常用默认收起，常用剧本可直接选用，展开后不会重复列出', async () => {
  library([script()]);
  const send = hostPanel();
  openPicker();
  await screen.findByRole('button', { name: '选用鸦影镇' });
  expect(screen.queryByRole('group', { name: '常用剧本' })).toBeNull();
  expect(screen.queryByRole('button', { name: '管理常用' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '我的剧本' }));
  expect(screen.queryByRole('button', { name: '选用黯月初升' })).toBeNull();
  expect(screen.getByRole('button', { name: '选用鸦影镇' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '全部' }));
  fireEvent.click(screen.getByRole('button', { name: '常用', expanded: false }));
  const quick = await screen.findByRole('group', { name: '常用剧本' });
  expect(within(quick).getByRole('button', { name: '鸦影镇' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '选用鸦影镇' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '管理常用' }));
  fireEvent.click(screen.getByRole('button', { name: '返回选择' }));
  fireEvent.click(screen.getByRole('button', { name: '常用', expanded: true }));
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '选用鸦影镇' }));
  expect(send).toHaveBeenCalledWith({ type: 'script', script: expect.objectContaining({ id: 'script-9' }) });
});

it('offers held library scripts beside the built-in ones and selects the whole script', async () => {
  library([script()]);
  const send = hostPanel();
  expect(screen.queryByText('全部剧本')).toBeNull();
  expect(screen.queryByRole('group', { name: '常用剧本' })).toBeNull();
  expect(screen.queryByRole('button', { name: '管理常用' })).toBeNull();
  openQuickPicks();
  const card = await screen.findByRole('button', { name: '鸦影镇' });
  expect(card.querySelector('img')?.getAttribute('src')).toBe('/compact/script-icon/custom-script.webp');
  expect(screen.getByRole('button', { name: /暗流涌动/ })).toBeTruthy();
  fireEvent.click(card);
  expect(send).toHaveBeenCalledWith({ type: 'script', script: { id: 'script-9', name: '鸦影镇', roles: ['imp', 'poisoner', 'washerwoman', 'librarian', 'empath'], minPlayers: 5, maxPlayers: 5 } });
});

it('marks the selected library script from the room snapshot', async () => {
  library([script()]);
  const base = hostSnapshot({ phase: 'setup' });
  hostPanel({ ...base, scriptId: 'script-9', script: { id: 'script-9', name: '鸦影镇', roles: ['Imp', 'Poisoner', 'Washerwoman', 'Librarian', 'Empath'], minPlayers: 5, maxPlayers: 15 } });
  expect(screen.getByRole('button', { name: '选择剧本' }).textContent).toContain('鸦影镇');
  openQuickPicks();
  expect((await screen.findByRole('button', { name: '鸦影镇' })).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: /暗流涌动/ }).getAttribute('aria-pressed')).toBe('false');
});

it('can replace a room copy after a held script was edited under its existing id', async () => {
  library([script()]);
  const send = hostPanel(hostSnapshot({ phase: 'setup', scriptId: 'script-9', script: {
    id: 'script-9', name: '鸦影镇', roles: ['Imp', 'Poisoner', 'Washerwoman', 'Librarian', 'Butler'], minPlayers: 5, maxPlayers: 15,
  } }));
  openQuickPicks();
  const card = await screen.findByRole('button', { name: '鸦影镇' });
  expect(card.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(card);
  expect(send).toHaveBeenCalledWith({ type: 'script', script: expect.objectContaining({ id: 'script-9', roles: script().roles }) });
});

it('explains why a library script whose roles are unregistered or disabled cannot be chosen', async () => {
  library([script({ roles: ['imp', 'ghost-role'] }), script({ id: 'script-8', name: '旧镇', roles: ['imp', 'poisoner'] })]);
  const send = hostPanel(hostSnapshot({ phase: 'setup', roles: roles.map(role => role.id === 'poisoner' ? { ...role, enabled: false } : role) }));
  openQuickPicks();
  const unregistered = await screen.findByRole('button', { name: /鸦影镇/ }) as HTMLButtonElement;
  const disabled = screen.getByRole('button', { name: /旧镇/ }) as HTMLButtonElement;
  expect([unregistered.disabled, disabled.disabled]).toEqual([false, false]);
  expect([unregistered.getAttribute('aria-disabled'), disabled.getAttribute('aria-disabled')]).toEqual(['true', 'true']);
  fireEvent.click(unregistered);
  expect(send).not.toHaveBeenCalled();
  expect(getToasts().map(entry => entry.message)).toContain('《鸦影镇》包含当前版本未注册或已禁用的角色，无法选择。');
});

it('selects a library script for an AI host as well', async () => {
  library([script()]);
  const send = vi.fn(() => true);
  const state = playerSnapshot({ phase: 'setup', rolesDealt: false, storytellerKind: 'ai', isRoomHost: true });
  state.network.enabledRoleIds = ROLES.map(role => role.id);
  render(<PublicSetupPanel snapshot={state} send={send} />);
  openQuickPicks();
  fireEvent.click(await screen.findByRole('button', { name: '鸦影镇' }));
  expect(send).toHaveBeenCalledWith({ type: 'script', script: expect.objectContaining({ id: 'script-9' }) });
});

it('explains an empty or unreadable library without hiding the built-in scripts', async () => {
  library([]);
  const { unmount } = render(<PublicSetupPanel snapshot={playerSnapshot({ phase: 'setup', rolesDealt: false, storytellerKind: 'ai', isRoomHost: true })} send={() => true} />);
  openPicker();
  fireEvent.click(screen.getByRole('button', { name: '我的剧本' }));
  expect(await screen.findByText('剧本库暂无剧本，可在剧本工坊新建或按 id 导入。')).toBeTruthy();
  unmount();
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('网络不可用'); }));
  render(<PublicSetupPanel snapshot={playerSnapshot({ phase: 'setup', rolesDealt: false, storytellerKind: 'ai', isRoomHost: true })} send={() => true} />);
  openPicker();
  expect(await screen.findByText('剧本库读取失败：网络不可用')).toBeTruthy();
  expect(screen.getByRole('button', { name: '当前剧本暗流涌动' })).toBeTruthy();
});

it('persists reordering, limits quick picks to six and keeps removed scripts in favorites', async () => {
  const pinned = ['tb', 'bmr', 'snv', 'ngj', 'afff', 'over-the-river'];
  const favorites = [...pinned, 'script-9'];
  const saved = library([script()], { favorites, pinned });
  const send = hostPanel();
  openQuickPicks();
  await screen.findByRole('button', { name: '无上愉悦' });
  fireEvent.click(screen.getByRole('button', { name: '管理常用' }));
  const add = screen.getByRole<HTMLButtonElement>('button', { name: '加入常用鸦影镇' });
  expect(add.disabled).toBe(true);
  fireEvent.keyDown(screen.getByRole('button', { name: /黯月初升，第2位/ }), { key: 'ArrowUp' });
  const remove = screen.getByRole<HTMLButtonElement>('button', { name: '移出常用暗流涌动' });
  await waitFor(() => expect(remove.disabled).toBe(false));
  expect(saved().pinned.slice(0, 2)).toEqual(['bmr', 'tb']);
  fireEvent.click(remove);
  await waitFor(() => expect(add.disabled).toBe(false));
  fireEvent.click(add);
  await waitFor(() => expect(saved()).toEqual({ favorites, pinned: ['bmr', 'snv', 'ngj', 'afff', 'over-the-river', 'script-9'] }));
  expect(send).not.toHaveBeenCalled();
  cleanup();
  hostPanel();
  openQuickPicks();
  await screen.findByRole('button', { name: '鸦影镇' });
  const quick = screen.getByRole('group', { name: '常用剧本' });
  expect(within(quick).getAllByRole('button').map(node => node.textContent)).toEqual(['黯月初升', '梦殒春宵', '无上愉悦', '愚者欢宴', 'Over the River', '鸦影镇']);
  const current = screen.getByRole('button', { name: '查看本局剧本详情' });
  expect(screen.getByRole('button', { name: '选择剧本' }).textContent).toContain('暗流涌动');
  fireEvent.click(current);
  expect(within(screen.getByRole('dialog')).getByRole('button', { name: /^洗衣妇：/ })).toBeTruthy();
});

it('从房间直接导入 JSON，可以继续编辑并只应用本局，不写入账号剧本库', async () => {
  library([]);
  const send = hostPanel();
  fireEvent.click(screen.getByRole('button', { name: '导入 JSON' }));
  fireEvent.change(screen.getByLabelText('粘贴剧本 JSON'), {
    target: { value: JSON.stringify([{ id: '_meta', name: '周末小镇' }, ...script().roles, 'chef']) },
  });
  expect(screen.getByText(/将跳过.*厨师/)).toBeTruthy();
  expect(screen.getByText('5 人')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '继续编辑' }));
  expect(screen.getByLabelText('剧本名称')).toHaveProperty('value', '周末小镇');
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '应用到本局' }));
  await waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'script', script: expect.objectContaining({
    name: '周末小镇', roles: script().roles, minPlayers: 5, maxPlayers: 5,
  }) }));
  expect(vi.mocked(fetch).mock.calls.some(([path]) => path === '/api/scripts')).toBe(false);
});

it('编辑房间副本保留原本角色，勾选保存才新建剧本，保存成功后直接可选', async () => {
  library([]);
  const send = hostPanel(hostSnapshot({ phase: 'setup', scriptId: 'local-copy', script: {
    id: 'local-copy', name: '鸦影镇', roles: ['Imp', 'Poisoner', 'Washerwoman', 'Librarian', 'Empath'], minPlayers: 5, maxPlayers: 5,
  } }));
  expect(screen.getByRole('button', { name: '选择剧本' }).textContent).toContain('鸦影镇');
  fireEvent.click(screen.getByRole('button', { name: '编辑当前剧本' }));
  expect(screen.getByLabelText('剧本名称')).toHaveProperty('value', '鸦影镇');
  fireEvent.click(screen.getByLabelText('同时保存到我的剧本库'));
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ script: script() }));
  fireEvent.click(screen.getByRole('button', { name: '应用到本局' }));
  await waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'script', script: {
    id: 'script-9', name: '鸦影镇', roles: script().roles, minPlayers: 5, maxPlayers: 5,
  } }));
  expect(fetch).toHaveBeenCalledWith('/api/scripts', expect.objectContaining({ method: 'POST', body: expect.any(String) }));
  openPicker();
  expect(await screen.findByRole('button', { name: '选用鸦影镇' })).toBeTruthy();
});

it('selects the entire official script from search without changing quick picks', async () => {
  const saved = library([]);
  const all = ROLES.map(role => ({ id: publicRoleAssetId(role.id), icon: role.id, team: role.category, name: role.name, enabled: true }));
  const send = hostPanel(hostSnapshot({ phase: 'setup', roles: all }));
  openPicker();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '愉悦' } });
  fireEvent.click(await screen.findByRole('button', { name: '选用无上愉悦' }));
  expect(send).toHaveBeenCalledWith({ type: 'script', script: {
    id: 'ngj', name: '无上愉悦', minPlayers: 5, maxPlayers: 6, roles: expect.arrayContaining([
      'clockmaker', 'investigator', 'empath', 'chambermaid', 'artist', 'sage', 'drunk', 'klutz', 'scarlet-woman', 'baron', 'imp',
    ]),
  } });
  expect(saved().pinned).toEqual(['tb', 'bmr', 'snv']);
});

it('keeps the Catfishing edition note in the tooltip and sends only its 24 playable roles', async () => {
  library([]);
  const all = ROLES.map(role => ({ id: publicRoleAssetId(role.id), icon: role.id, team: role.category, name: role.name, enabled: true }));
  const send = hostPanel(hostSnapshot({ phase: 'setup', roles: all }));
  openPicker();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'catfishing' } });
  const card = await screen.findByRole('button', { name: '选用瓦釜雷鸣' });
  const note = '24 角色版，不含失忆者和可选旅行者。';
  expect(card.textContent).not.toContain(note);
  expect(card.title).toContain(note);
  fireEvent.click(card);
  expect(send).toHaveBeenCalledWith({ type: 'script', script: {
    id: 'catfishing', name: '瓦釜雷鸣', minPlayers: 7, maxPlayers: 15,
    roles: expect.arrayContaining(['balloonist', 'cannibal', 'widow', 'pithag', 'fanggu']),
  } });
  expect(send.mock.calls[0]).toMatchObject([{ script: { roles: expect.objectContaining({ length: 24 }) } }]);
});

it('refreshes on conflict instead of overwriting favorites saved from another page', async () => {
  const saved = library([script()]);
  hostPanel();
  openQuickPicks();
  await screen.findByRole('button', { name: '鸦影镇' });
  fireEvent.click(screen.getByRole('button', { name: '管理常用' }));
  saved().favorites.push('ngj');
  fireEvent.click(screen.getByRole('button', { name: '移出常用鸦影镇' }));
  expect(await screen.findByText(/其他页面已修改/)).toBeTruthy();
  expect(screen.getByRole('button', { name: '加入常用无上愉悦' })).toBeTruthy();
  expect(saved().pinned).toContain('script-9');
});

it('rolls back an unsuccessful write instead of presenting the new order as saved', async () => {
  library([script()]);
  hostPanel();
  openQuickPicks();
  await screen.findByRole('button', { name: '鸦影镇' });
  fireEvent.click(screen.getByRole('button', { name: '管理常用' }));
  vi.mocked(fetch).mockRejectedValueOnce(new Error('网络不可用'));
  fireEvent.click(screen.getByRole('button', { name: '移出常用鸦影镇' }));
  expect(await screen.findByText(/保存失败/)).toBeTruthy();
  expect(screen.getByRole('button', { name: '移出常用鸦影镇' })).toBeTruthy();
});

it('shows the custom script artwork and player range for an unknown script id', () => {
  const base = hostSnapshot();
  const { container } = render(<ScriptInfo snapshot={{ ...base, scriptId: 'script-9', script: { id: 'script-9', name: '鸦影镇', roles: ['Imp'], minPlayers: 7, maxPlayers: 12 } }} selection={null} choose={() => {}} />);
  expect(container.querySelector('.script-info__heading img')?.getAttribute('src')).toBe('/compact/script-icon/custom-script.webp');
  expect(screen.getByText('7–12 人')).toBeTruthy();
});
