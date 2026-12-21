// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AccountLobby } from '../../src/app/shell/AccountLobby';
import { AdminPage } from '../../src/features/admin/AdminPage';
import { SettingsPage } from '../../src/features/account/SettingsPage';
import { profile } from '../fixtures/snapshots';

const admin = { ...profile, role: 'admin' as const };
const game = { gameId: 'g1', roomId: 'r1', title: '月下小镇', source: 'room', roster: 'mixed', storytellerType: 'ai',
  startedAt: 100, endedAt: 200, status: 'finished', winner: null, revealed: false, incomplete: false };
const trace = { attemptId: 'try1', requestId: 'req1', kind: 'initial', gameId: 'g1', roomId: 'r1', actorId: 'actor1',
  actorKind: 'player', roleId: null, seat: 1, day: 1, task: 'speak', model: 'test-model', provider: 'ustc', startedAt: 100,
  completedAt: 102, durationMs: 2, promptDigest: null, contentDigest: null, status: 'failed', usage: null,
  parseStatus: 'skipped', executionStatus: 'unknown', expired: false };
const page = (items: unknown[], nextCursor: unknown = null) => ({ items, nextCursor });
afterEach(() => { cleanup(); sessionStorage.clear(); history.replaceState({}, '', '/'); vi.unstubAllGlobals(); });

function stubFetch() {
  const fetcher = vi.fn(async (path: string) => {
    if (path === '/api/auth/me') return Response.json({ ...admin, avatar: null });
    if (path === '/api/rooms/mine') return Response.json({ activeRoom: null });
    if (path.startsWith('/api/admin/accounts')) return Response.json({ accounts: [], total: 65 });
    if (path.startsWith('/api/admin/rooms')) return Response.json({ rooms: [], total: 65 });
    if (path.startsWith('/api/admin/invitations')) return Response.json({ invitations: [], total: 65 });
    if (path.startsWith('/api/admin/admission-plugins')) return Response.json({ plugins: [{
      id: 'invitation-code', title: '邀请码注册', version: '1.0.0',
      fields: [{ name: 'code', label: '邀请码', required: true, maxLength: 16 }],
      enabled: true, updatedAt: null, updatedBy: null,
    }] });
    if (path.endsWith('/ai-usage')) return Response.json({ requestCount: 0, succeededCount: 0, failedCount: 0, pendingCount: 0,
      cancelledCount: 0, usageReportedCount: 0, inputTokens: 0, outputTokens: 0, cacheReportedCount: 0, cachedInputTokens: 0, cacheEligibleInputTokens: 0, models: [] });
    if (path.startsWith('/api/admin/games/g1/events')) return Response.json({ scope: 'full', ...page([]) });
    if (path === '/api/admin/games/g1') return Response.json({ ...game, participants: [] });
    if (path.startsWith('/api/admin/games')) return Response.json(page([game], { at: 100, gameId: 'g1' }));
    if (path === '/api/admin/llm-requests/try1') return Response.json({ ...trace, requestBody: '{"prompt":"详情已重新读取"}', responseBody: null,
      responseText: null, parsedResult: null, executionResult: null, error: { code: 'http-error' } });
    if (path.startsWith('/api/admin/llm-requests')) return Response.json(page([trace], { startedAt: 100, attemptId: 'try1' }));
    if (path === '/api/avatar-frames') return Response.json({ frames: [] });
    if (path === '/api/bubble-themes') return Response.json({ themes: [] });
    if (path === '/api/card-backs') return Response.json({ cardBacks: [] });
    if (path === '/api/ai-presets') return Response.json({ presets: [] });
    if (path === '/api/accounts/me/ai-settings') return Response.json({ entries: [], updatedAt: null });
    return Response.json({ incoming: [], outgoing: [], friends: [], total: 0 });
  });
  vi.stubGlobal('fetch', fetcher);
  vi.stubGlobal('scrollTo', vi.fn());
  return fetcher;
}

it.each([
  ['#settings/account', '账号'], ['#settings/privacy', '隐私'], ['#admin/rooms', '房间管理'],
])('preserves %s while validating a session without a cached profile', async (hash, tab) => {
  history.replaceState({}, '', hash);
  stubFetch();
  render(<AccountLobby onEnterRoom={() => {}} />);
  await waitFor(() => expect(screen.getByRole('tab', { name: tab }).getAttribute('aria-selected')).toBe('true'));
  expect(location.hash).toBe(hash);
});

it('restores game filters, cursor history and the selected detail using fresh server reads', async () => {
  history.replaceState({}, '', '#admin/games');
  const fetcher = stubFetch();
  let view = render(<AdminPage profile={admin} onHome={vi.fn()} />);
  await screen.findByText('月下小镇');
  fireEvent.change(screen.getByLabelText('对局状态'), { target: { value: 'finished' } });
  await waitFor(() => expect((screen.getByRole('button', { name: '下一页' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  await screen.findByText('第 2 页');
  fireEvent.click(await screen.findByRole('button', { name: /查看对局.*详情/ }));
  await screen.findByRole('button', { name: '查看本局 AI 日志' });
  view.unmount(); fetcher.mockClear();
  view = render(<AdminPage profile={admin} onHome={vi.fn()} />);
  await screen.findByRole('button', { name: '查看本局 AI 日志' });
  expect(fetcher.mock.calls.some(([path]) => path === '/api/admin/games/g1')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '返回对局列表' }));
  await screen.findByText('第 2 页');
  expect((screen.getByLabelText('对局状态') as HTMLSelectElement).value).toBe('finished');
  await waitFor(() => expect((screen.getByRole('button', { name: '上一页' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: '上一页' }));
  await screen.findByText('第 1 页');
  view.unmount();
});

it('restores AI request filters, cursor history and its selected detail', async () => {
  history.replaceState({}, '', '#admin/traces');
  const fetcher = stubFetch();
  let view = render(<AdminPage profile={admin} onHome={vi.fn()} />);
  await screen.findAllByText('test-model');
  fireEvent.change(screen.getByLabelText('模型'), { target: { value: 'test-model' } });
  fireEvent.click(screen.getByRole('button', { name: '筛选请求' }));
  await waitFor(() => expect((screen.getByRole('button', { name: '下一页' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  await screen.findByText('第 2 页');
  fireEvent.click(await screen.findByRole('button', { name: '查看请求 try1' }));
  await screen.findByText(/详情已重新读取/);
  view.unmount(); fetcher.mockClear();
  view = render(<AdminPage profile={admin} onHome={vi.fn()} />);
  await screen.findByText(/详情已重新读取/);
  expect(fetcher.mock.calls.some(([path]) => path === '/api/admin/llm-requests/try1')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '返回请求列表' }));
  await screen.findByText('第 2 页');
  expect((screen.getByLabelText('模型') as HTMLInputElement).value).toBe('test-model');
  expect(fetcher.mock.calls.some(([path]) => path.includes('model=test-model') && path.includes('afterAttemptId=try1'))).toBe(true);
  view.unmount();
});

it('honors repeated explicit game and AI links over previously cached navigation', async () => {
  history.replaceState({}, '', '#admin/traces');
  const fetcher = stubFetch();
  const expectScopedLog = async () => {
    expect(screen.queryByLabelText('对局 ID')).toBeNull();
    expect(screen.getByText('仅显示本局的 AI 请求')).toBeTruthy();
    await waitFor(() => expect(fetcher.mock.calls.at(-1)?.[0]).toContain('/admin/llm-requests?gameId=g1'));
  };
  render(<AdminPage profile={admin} onHome={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '查看请求 try1' }));
  fireEvent.click(await screen.findByRole('button', { name: '查看对应对局' }));
  await screen.findByRole('button', { name: '查看本局 AI 日志' });
  fireEvent.click(screen.getByRole('button', { name: '返回对局列表' }));
  fireEvent.click(screen.getByRole('tab', { name: 'AI 日志' }));
  const request = screen.queryByRole('button', { name: '查看请求 try1' });
  if (request) fireEvent.click(request);
  fireEvent.click(await screen.findByRole('button', { name: '查看对应对局' }));
  fireEvent.click(await screen.findByRole('button', { name: '查看本局 AI 日志' }));
  await expectScopedLog();
  fireEvent.click(screen.getByRole('button', { name: '清空筛选' }));
  fireEvent.click(await screen.findByRole('button', { name: '查看请求 try1' }));
  fireEvent.click(await screen.findByRole('button', { name: '查看对应对局' }));
  fireEvent.click(await screen.findByRole('button', { name: '查看本局 AI 日志' }));
  await expectScopedLog();
});

it('restores invitation pagination and isolates the cached state between accounts', async () => {
  // 邀请码管理在「注册准入」面板内打开：每次挂载都要重新点「管理」，分页位置按 admin:<账号> 恢复。
  history.replaceState({}, '', '#admin/admission');
  const fetcher = stubFetch();
  const manage = async () => { fireEvent.click(await screen.findByRole('button', { name: '管理' })); };
  let view = render(<AdminPage profile={admin} onHome={vi.fn()} />);
  await manage();
  await waitFor(() => expect((screen.getByRole('button', { name: '下一页' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  await waitFor(() => expect(fetcher.mock.calls.some(([path]) => path === '/api/admin/invitations?offset=20&limit=20')).toBe(true));
  view.unmount(); fetcher.mockClear();
  view = render(<AdminPage profile={admin} onHome={vi.fn()} />);
  await manage();
  await waitFor(() => expect(fetcher.mock.calls.some(([path]) => path === '/api/admin/invitations?offset=20&limit=20')).toBe(true));
  view.unmount(); fetcher.mockClear();
  render(<AdminPage profile={{ ...admin, id: 'another-admin' }} onHome={vi.fn()} />);
  await manage();
  await waitFor(() => expect(fetcher.mock.calls.some(([path]) => path === '/api/admin/invitations?offset=0&limit=20')).toBe(true));
  expect(fetcher.mock.calls.some(([path]) => path === '/api/admin/invitations?offset=20&limit=20')).toBe(false);
});

it('falls back to a usable page when cached navigation data is malformed or storage is unavailable', async () => {
  history.replaceState({}, '', '#admin/accounts');
  sessionStorage.setItem(`ticktale.view.v1.admin:${admin.id}.accounts`, '{broken');
  stubFetch();
  const view = render(<AdminPage profile={admin} onHome={vi.fn()} />);
  await screen.findByText('没有符合条件的账号');
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
  view.unmount();
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  render(<AdminPage profile={admin} onHome={vi.fn()} />);
  await screen.findByText('没有符合条件的账号');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'alice' } });
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('alice');
  vi.restoreAllMocks();
});

it.each([
  { roster: '', status: '', source: '', storytellerType: '', favorites: '', obsolete: 'x' },
  { roster: 'unknown', status: '', source: '', storytellerType: '', favorites: '' },
])('discards game filters that are no longer valid: %j', async saved => {
  history.replaceState({}, '', '#admin/games');
  sessionStorage.setItem(`ticktale.view.v1.admin:${admin.id}.games.filters`, JSON.stringify(saved));
  const fetcher = stubFetch();
  render(<AdminPage profile={admin} onHome={vi.fn()} />);
  await screen.findByText('月下小镇');
  expect(fetcher.mock.calls[0]?.[0]).toBe('/api/admin/games');
});

it('restores the settings tab after remount and follows browser navigation', async () => {
  history.replaceState({}, '', '#settings');
  stubFetch();
  const props = { profile, transport: { updateProfile: vi.fn() }, onUpdate: vi.fn(), onHome: vi.fn(), notify: vi.fn() };
  const view = render(<SettingsPage {...props} />);
  fireEvent.click(screen.getByRole('tab', { name: '账号' }));
  expect(location.hash).toBe('#settings/account');
  view.unmount();
  render(<SettingsPage {...props} />);
  expect(screen.getByRole('tab', { name: '账号' }).getAttribute('aria-selected')).toBe('true');
  await act(async () => { history.replaceState({}, '', '#settings/privacy'); window.dispatchEvent(new PopStateEvent('popstate')); });
  expect(screen.getByRole('tab', { name: '隐私' }).getAttribute('aria-selected')).toBe('true');
});

it('restores the admin module, submitted search, status and page after remount', async () => {
  history.replaceState({}, '', '#admin');
  const fetcher = stubFetch();
  const view = render(<AdminPage profile={admin} onHome={vi.fn()} />);
  await screen.findByText('没有符合条件的账号');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'alice' } });
  fireEvent.click(screen.getByRole('button', { name: '搜索账号' }));
  fireEvent.change(screen.getByRole('combobox', { name: '状态筛选' }), { target: { value: 'disabled' } });
  await waitFor(() => expect((screen.getByRole('button', { name: '下一页' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  await waitFor(() => expect(fetcher.mock.calls.some(([path]) => path.includes('offset=20'))).toBe(true));
  view.unmount();
  fetcher.mockClear();
  const restored = render(<AdminPage profile={admin} onHome={vi.fn()} />);
  await screen.findByText('没有符合条件的账号');
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('alice');
  expect((screen.getByRole('combobox', { name: '状态筛选' }) as HTMLSelectElement).value).toBe('disabled');
  expect(fetcher.mock.calls[0]?.[0]).toContain('query=alice');
  expect(fetcher.mock.calls[0]?.[0]).toContain('offset=20');
  fireEvent.click(screen.getByRole('tab', { name: '房间管理' }));
  await screen.findByText('没有符合条件的房间');
  expect(location.hash).toBe('#admin/rooms');
  restored.unmount();
  render(<AdminPage profile={admin} onHome={vi.fn()} />);
  await screen.findByText('没有符合条件的房间');
  expect(screen.getByRole('tab', { name: '房间管理' }).getAttribute('aria-selected')).toBe('true');
});
