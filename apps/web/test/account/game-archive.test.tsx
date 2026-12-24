// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mockDialogMethods } from '../fixtures/dialog';
import { ProfilePage } from '../../src/features/account/ProfilePage';
import { AdminPage } from '../../src/features/admin/AdminPage';
import { profile } from '../fixtures/snapshots';
import { journalEntry } from '../fixtures/journal';
import { ArchiveEvents } from '../../src/features/records/ArchiveEvents';
import type { AdminGameRecordDetailDto, AdminGameRecordSummaryDto } from '@ticktale/protocol';
import { clearRemarks, setRemarkInStore } from '../../src/features/friends/remarkStore';
import { ToastViewport } from '../../src/shared/ui/ToastViewport';
import { clearToasts } from '../../src/shared/ui/useToast';

const game = { gameId: 'g1', roomId: 'r1', title: '月下小镇', source: 'room', roster: 'mixed', storytellerType: 'ai',
  startedAt: 100, endedAt: null, status: 'running', winner: null, revealed: false, incomplete: false } satisfies AdminGameRecordSummaryDto;
const mine = { ...game, canFavorite: false, favorited: false };
const trace = { attemptId: 'try1', requestId: 'req1', kind: 'initial', gameId: 'g1', roomId: 'r1', actorId: 'actor1',
  actorKind: 'player', roleId: null, seat: 1, day: 1, task: 'speak', model: 'test-model', provider: 'ustc', startedAt: 100,
  completedAt: 102, durationMs: 2, promptDigest: null, contentDigest: null, status: 'failed', usage: null,
  parseStatus: 'skipped', executionStatus: 'unknown', expired: false };
const body = { ...trace, requestBody: '{"prompt":"私有提示"}', responseBody: null, responseText: null, parsedResult: null,
  executionResult: null, error: { code: 'http-error' } };
const page = (items: unknown[], nextCursor: unknown = null) => ({ items, nextCursor });
const chat = (order: number, text: string) => ({ id: 'chat-' + order, order, payload: { kind: 'chat', entry: {
  seq: order, at: 120, body: text, sender: { accountId: 'other', displayName: '村民' } } } });
const nomination = { id: 'j1', order: 1, payload: { kind: 'journal', entry: {
  id: 'j1', seq: 1, day: 1, phase: 'day', category: 'publicAction', audience: { kind: 'public' },
  event: { type: 'nomination.made', nominator: 1, nominee: 3 },
} } };
beforeEach(mockDialogMethods);
afterEach(() => { cleanup(); clearToasts(); clearRemarks(); vi.useRealTimers(); vi.unstubAllGlobals(); });
function own() {
  render(<><ProfilePage profile={profile} onHome={vi.fn()} onSettings={vi.fn()} activeRoom={null} onResume={vi.fn()} /><ToastViewport /></>);
  fireEvent.click(screen.getByRole('tab', { name: '我的对局' }));
}
it('后台能按开局人检索线下说书，列表和详情均隐藏内部编号', async () => {
  const offline = { ...game, gameId: 'offline-1', source: 'live-storytelling', title: '周末说书',
    starterDisplayName: '小月', starterUsername: 'alice' };
  const fetcher = vi.fn(async (path: string) => {
    if (path.startsWith('/api/admin/accounts')) return Response.json({ accounts: [], total: 0 });
    if (path.startsWith('/api/admin/games/offline-1/events')) return Response.json({ scope: 'full', ...page([nomination]) });
    if (path === '/api/admin/games/offline-1') return Response.json({ ...offline, progress: '第 1 天 · 提名', participants: [{
      actorId: 'internal-actor', kind: 'player', actorType: 'human', accountId: null, displayName: null,
      seat: 1, role: 'unknown-role-code', alignment: null, alive: null, won: null,
    }] });
    const params = new URL(path, location.href).searchParams;
    if (params.get('source') === 'live-storytelling' && params.get('query') === '@alice') {
      return Response.json(page([offline]));
    }
    return Response.json(page(params.has('query') ? [] : [game]));
  });
  vi.stubGlobal('fetch', fetcher);
  render(<AdminPage profile={{ ...profile, role: 'admin' }} onHome={vi.fn()} />);
  fireEvent.click(screen.getByRole('tab', { name: '对局记录' }));
  expect((screen.getByLabelText('参与身份') as HTMLSelectElement).value).toBe('');
  await screen.findByText(/#r1/);
  expect(screen.getByText('未记录')).toBeTruthy();
  expect(screen.getByRole('columnheader', { name: '类型' })).toBeTruthy();
  expect(screen.getByRole('cell', { name: '联机对局' })).toBeTruthy();
  fireEvent.change(screen.getByRole('combobox', { name: '类型' }), { target: { value: 'live-storytelling' } });
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索对局' }), { target: { value: ' @alice ' } });
  fireEvent.click(screen.getByRole('button', { name: '搜索对局' }));
  await screen.findByText('周末说书');
  expect(screen.getByRole('cell', { name: '线下说书' })).toBeTruthy();
  expect(screen.getByText('小月')).toBeTruthy();
  expect(screen.getByText('@alice')).toBeTruthy();
  expect(screen.queryByText(/#r1/)).toBeNull();
  expect(screen.queryByTitle(offline.gameId)).toBeNull();
  expect(document.body.textContent).not.toContain(offline.gameId);
  fireEvent.click(screen.getByRole('button', { name: /查看对局.*周末说书/ }));
  await screen.findByText('未知角色');
  await screen.findByText(/提名了/);
  expect(screen.getByText('第 1 天 · 提名')).toBeTruthy();
  expect(screen.getByText('@alice')).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/对局 ID|房间 ID|offline-1|internal-actor|unknown-role-code|r1/);
  fireEvent.click(screen.getByRole('button', { name: '返回对局列表' }));
  fireEvent.click(screen.getByRole('button', { name: '清除筛选' }));
  await screen.findByText(/#r1/);
});

it('混合游客局可按编号查看相关记录，缺失的历史操作不推断，也不读聊天和 AI 用量', async () => {
  const mixed = { ...game, starterDisplayName: '游客 #ABC9', status: 'finished', endedAt: 3600100, winner: 'good',
    guest: { identity: 'mixed', codes: ['ABC9', 'B123'], scriptName: '测试剧本', seatCount: 8 } };
  const fetcher = vi.fn(async (path: string) => {
    if (path.startsWith('/api/admin/accounts')) return Response.json({ accounts: [], total: 0 });
    if (path === '/api/admin/games/g1') return Response.json({ ...mixed, participants: [] });
    if (path.startsWith('/api/admin/usage/history?')) return Response.json({ total: 0, more: false, items: [] });
    return Response.json(page(path.includes('identity=mixed') ? [mixed] : []));
  });
  vi.stubGlobal('fetch', fetcher);
  render(<AdminPage profile={{ ...profile, role: 'admin' }} onHome={vi.fn()} />);
  fireEvent.click(screen.getByRole('tab', { name: '对局记录' }));
  fireEvent.change(screen.getByLabelText('参与身份'), { target: { value: 'mixed' } });
  fireEvent.click(await screen.findByRole('button', { name: /查看对局.*月下小镇/ }));
  await screen.findByText('测试剧本');
  expect(screen.getByText(/#B123/)).toBeTruthy();
  expect(screen.getByText('8 席')).toBeTruthy();
  expect(screen.queryByText('参与者')).toBeNull();
  await screen.findByText(/仅保留了对局摘要/);
  fireEvent.click(screen.getByRole('button', { name: /#B123/ }));
  await waitFor(() => expect(fetcher.mock.calls.at(-1)?.[0]).toContain('code=B123'));
  expect(fetcher.mock.calls.some(([url]) => /\/events|ai-usage/.test(url))).toBe(false);
});

it('游客说书与账号局共用参与者和事件复盘，发牌前的配置从本次说书记录查看', async () => {
  const story = { ...game, source: 'live-storytelling', roomId: null, title: '深夜小镇', storytellerType: 'human',
    guest: { identity: 'guest', codes: ['7BB3'], scriptName: '凶宅', seatCount: 7 } };
  const fetcher = vi.fn(async (path: string) => {
    if (path.startsWith('/api/admin/accounts')) return Response.json({ accounts: [], total: 0 });
    if (path.startsWith('/api/admin/games/g1/events')) return Response.json({ scope: 'full', ...page([nomination]) });
    if (path === '/api/admin/games/g1') return Response.json({ ...story, spaceId: 'space-one', progress: '第 1 天 · 提名',
      participants: [{ actorId: 'a', accountId: null, kind: 'player', actorType: 'simulated', seat: 1,
        displayName: '小月', role: 'imp', alignment: 'evil', alive: true, won: null }] });
    if (path.startsWith('/api/admin/games')) return Response.json(page([story]));
    const q = new URL(path, location.href).searchParams;
    if (q.get('spaceId') === 'space-one' && !q.has('gameId')) {
      return Response.json({ total: 1, more: false, items: [{ id: 7, at: 101, mode: 'live-storytelling', spaceId: 'space-one',
        roomId: null, gameId: null, codes: ['7BB3'], actor: '7BB3', kind: 'action', phase: '准备中', label: '选择剧本',
        title: '深夜小镇', seatCount: 7 }] });
    }
    throw Error(path);
  });
  vi.stubGlobal('fetch', fetcher);
  render(<AdminPage profile={{ ...profile, role: 'admin' }} onHome={vi.fn()} />);
  fireEvent.click(screen.getByRole('tab', { name: '对局记录' }));
  fireEvent.click(await screen.findByRole('button', { name: /查看对局.*深夜小镇/ }));
  await screen.findByText(/提名了/);
  expect(screen.getByRole('heading', { name: '参与者' })).toBeTruthy();
  expect(screen.getByText('小恶魔')).toBeTruthy();
  expect(screen.getByText('第 1 天 · 提名')).toBeTruthy();
  expect(screen.getByText('事件与公开聊天')).toBeTruthy();
  expect(fetcher.mock.calls.some(([path]) => path.includes('/usage/history'))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '本次说书记录' }));
  await screen.findByText('选择剧本');
  fireEvent.click(screen.getByRole('button', { name: '返回对局详情' }));
  await screen.findByText('凶宅');
});

it('uses archived player seats in public dialogue, distinguishing namesakes and preserving nonplayer names', async () => {
  const participants: AdminGameRecordDetailDto['participants'] = ([
    { actorId: 'human-actor', accountId: 'human-account', kind: 'player', actorType: 'human', seat: 2, displayName: '村民' },
    { actorId: 'ai-actor', accountId: null, kind: 'player', actorType: 'ai', seat: 10, displayName: '村民' },
    { actorId: 'storyteller', accountId: 'storyteller', kind: 'storyteller', actorType: 'human', seat: null, displayName: '说书人' },
  ] as const).map(participant => ({ ...participant, role: null, alignment: null, alive: null, won: null }));
  const messages = ([
    ['human-account', '村民', '真人发言'], ['ai-actor', '村民', 'AI 发言'],
    ['storyteller', '说书人', '白天开始'], ['unknown', '旧友', '旧消息'],
  ] as const).map(([accountId, displayName, text], i) => ({ ...chat(i + 1, text), payload: { kind: 'chat', entry: {
    seq: i + 1, at: 120, body: text, sender: { accountId, displayName },
  } } }));
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ scope: 'full', ...page(messages) })));
  render(<ArchiveEvents admin={false} game={{ ...game, status: 'finished', participants }} onDenied={vi.fn()} />);
  await screen.findByText('真人发言');
  const heading = (body: string) => screen.getByText(body).closest('.archive-chat')!.querySelector('header strong')!;
  expect(heading('真人发言').textContent).toBe('2号 村民');
  expect(heading('AI 发言').textContent).toBe('10号 村民');
  expect(heading('白天开始').textContent).toBe('说书人');
  expect(heading('旧消息').textContent).toBe('旧友');
  expect(heading('真人发言').querySelector('.game-text--seat')?.textContent).toBe('2号');
  act(() => setRemarkInStore(profile.id, 'human-account', '好友备注'));
  expect(heading('真人发言').textContent).toBe('2号 好友备注');
  act(() => setRemarkInStore(profile.id, 'human-account', null));
  expect(heading('真人发言').textContent).toBe('2号 村民');
});

it('pages and filters own independent archives and renders the permitted event stream', async () => {
  const fetcher = vi.fn(async (path: string) => {
    const url = new URL(path, 'http://local');
    if (url.pathname === '/api/games/g1/events') return Response.json({ scope: 'visible', ...page([
      chat(1, '公开聊天'), { id: 'event2', order: 2, payload: { kind: 'journal', entry: journalEntry(24, { type: 'choice.passed', chooserSeat: 1, displayRole: 'monk', choiceKind: 'player' }) } },
    ]) });
    if (url.pathname === '/api/games/g1') return Response.json({ ...mine, participants: [] });
    if (url.pathname !== '/api/games') throw Error(path);
    return Response.json(page([mine], { at: 100, gameId: 'g1' }));
  });
  vi.stubGlobal('fetch', fetcher); own();
  const opened = () => screen.findByRole('button', { name: /查看对局.*月下小镇/ });
  await opened();
  for (const value of ['human', 'ai', 'mixed']) {
    fireEvent.change(screen.getByLabelText('玩家阵容'), { target: { value } });
    await waitFor(() => expect(fetcher.mock.calls.at(-1)?.[0]).toContain('roster=' + value));
    await opened();
  }
  for (const value of ['interrupted', 'running']) {
    fireEvent.change(screen.getByLabelText('对局状态'), { target: { value } });
    await waitFor(() => expect(fetcher.mock.calls.at(-1)?.[0]).toContain('status=' + value));
    await opened();
  }
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  await waitFor(() => expect(fetcher.mock.calls.at(-1)?.[0]).toContain('afterGameId=g1'));
  expect(fetcher.mock.calls.at(-1)?.[0]).toContain('roster=mixed');
  fireEvent.click(await opened());
  await screen.findByText('公开聊天');
  expect(document.querySelector('.journal-summary')?.textContent).toBeTruthy();
  expect(screen.queryByRole('button', { name: /AI 日志/ })).toBeNull();
  expect(fetcher.mock.calls.some(([path]) => path.includes('/admin/'))).toBe(false);
});
it('replaces the visible stream after reveal, even when its page previously had no next cursor', async () => {
  let revealed = false;
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path.startsWith('/api/games/g1/events')) return Response.json({ scope: revealed ? 'full' : 'visible',
      ...page(path.includes('scope=full') ? [] : [chat(1, revealed ? '完整流中的发言' : '局内投影')]) });
    if (path === '/api/games/g1') return Response.json({ ...mine, status: revealed ? 'finished' : 'running', revealed, participants: [] });
    return Response.json(page([mine]));
  }));
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }); own();
  fireEvent.click(await screen.findByRole('button', { name: /查看对局.*月下小镇/ }));
  await screen.findByText('局内投影'); revealed = true;
  await act(async () => { vi.advanceTimersByTime(3000); });
  await screen.findByText('完整记录');
  expect(screen.queryByText('局内投影')).toBeNull();
  expect(vi.mocked(fetch).mock.calls.some(([p]) => String(p).includes('scope=visible') && String(p).includes('afterOrder=1'))).toBe(true);
});
it('moves from a game to its attempts, reads only the selected body, refreshes late HTTP text and clears access on denied export', async () => {
  let visits = 0;
  let late!: (response: Response) => void;
  const fetcher = vi.fn(async (path: string) => {
    if (path.startsWith('/api/admin/accounts')) return Response.json({ accounts: [], total: 0 });
    if (path === '/api/admin/games/g1/ai-usage') return Response.json({ requestCount: 4, succeededCount: 2, failedCount: 1, pendingCount: 1,
      cancelledCount: 0, usageReportedCount: 3, inputTokens: 1300, outputTokens: 400,
      cacheReportedCount: 2, cachedInputTokens: 800, cacheEligibleInputTokens: 1000, models: ['test-model'] });
    if (path.startsWith('/api/admin/games/g1/events')) return Response.json({ scope: 'full', ...page([]) });
    if (path === '/api/admin/games/g1') return Response.json({ ...game, participants: [] });
    if (path.startsWith('/api/admin/games')) return Response.json(page([game]));
    if (path.endsWith('/export')) return Response.json({}, { status: 403 });
    if (path === '/api/admin/llm-requests/try1') {
      visits++;
      if (visits === 3) return new Promise<Response>(done => { late = done; });
      return Response.json({ ...body, responseBody: visits === 2 ? '<script>late</script>' : null });
    }
    if (path.startsWith('/api/admin/llm-requests?gameId=g1')) return Response.json(page([trace, { ...trace, attemptId: 'try2' }]));
    throw Error(path);
  });
  vi.stubGlobal('fetch', fetcher); vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  render(<AdminPage profile={{ ...profile, role: 'admin' }} onHome={vi.fn()} />);
  fireEvent.click(screen.getByRole('tab', { name: '对局记录' }));
  fireEvent.click(await screen.findByRole('button', { name: /查看对局.*月下小镇/ }));
  await screen.findByText('1,700');
  expect(screen.getByText('80%')).toBeTruthy();
  expect(screen.getByText(/2 \/ 4 次请求上报缓存/)).toBeTruthy();
  fireEvent.click(await screen.findByRole('button', { name: '查看本局 AI 日志' }));
  fireEvent.click(await screen.findByRole('button', { name: /查看请求 try1/ }));
  await screen.findByText(/私有提示/);
  await act(async () => { vi.advanceTimersByTime(3000); });
  await screen.findByText('<script>late</script>');
  expect(fetcher.mock.calls.some(([p]) => p.endsWith('/try2'))).toBe(false);
  await act(async () => { vi.advanceTimersByTime(3000); });
  fireEvent.click(screen.getByRole('button', { name: '下载 JSON' }));
  await screen.findByText(/管理权限已失效/);
  await act(async () => { late(Response.json(body)); });
  expect(screen.queryByText(/私有提示/)).toBeNull();
  const calls = fetcher.mock.calls.length;
  await act(async () => { vi.advanceTimersByTime(9000); });
  expect(fetcher.mock.calls.length).toBe(calls);
});
it('writes favorites only on eligible references and retains independent archives after leaving the window', async () => {
  let saved = false;
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (path.endsWith('/favorite')) { saved = init?.method === 'PUT'; return Response.json({ ok: true }); }
    if (path.startsWith('/api/games/g1/events')) return Response.json({ scope: 'visible', ...page([]) });
    if (path === '/api/games/g1') return Response.json({ ...mine, participants: [] });
    const eligible = { ...mine, gameId: 'g2', title: '已结算的对局', status: 'finished', roster: 'human', canFavorite: true, favorited: saved };
    return Response.json(page(path.includes('favorites=true') ? (saved ? [eligible] : []) : [eligible, mine]));
  });
  vi.stubGlobal('fetch', fetcher); own();
  fireEvent.click(await screen.findByRole('button', { name: /^收藏对局 已结算的对局/ }));
  await screen.findByRole('button', { name: /^取消收藏对局 已结算的对局/ });
  expect(await screen.findByText('已收藏对局')).toBeTruthy();
  expect(screen.getByText('已收藏对局').closest('.archive-workspace')).toBeNull();
  expect(screen.queryByRole('button', { name: /^收藏对局 月下小镇/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '收藏对局' }));
  fireEvent.click(await screen.findByRole('button', { name: /^取消收藏对局 已结算的对局/ }));
  await screen.findByText('没有符合条件的对局');
  expect(fetcher.mock.calls.filter(([p]) => p.endsWith('/favorite')).map(([, init]) => init?.method)).toEqual(['PUT', 'DELETE']);
  fireEvent.click(screen.getByRole('button', { name: '全部对局' }));
  fireEvent.click(await screen.findByRole('button', { name: /查看对局.*月下小镇/ }));
  await screen.findByText(/仅支持收藏最近 20 场计入战绩的对局/);
});
it('announces a rejected favorite update outside the records while keeping the action retryable', async () => {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path.endsWith('/favorite')) return Response.json({ error: { code: 'favorite-limit-reached', message: 'limit' } }, { status: 409 });
    return Response.json(page([{ ...mine, canFavorite: true }]));
  }));
  own();
  fireEvent.click(await screen.findByRole('button', { name: /^收藏对局 月下小镇/ }));
  const message = '收藏已达 20 场上限，请先取消其他收藏。';
  const notice = await screen.findByText(message);
  expect(notice.closest('.archive-workspace')).toBeNull();
  expect((screen.getByRole('button', { name: /^收藏对局 月下小镇/ }) as HTMLButtonElement).disabled).toBe(false);
});
it('sends attempt filters and cursor, distinguishes unknown usage and execution expiry, and exports the authenticated DTO', async () => {
  const current = { ...trace, executionStatus: 'expired' };
  const exported = { ...body, ...current, responseText: '附件专用内容', parsedResult: { full: ['保留完整结果'] } };
  const create = vi.fn(() => 'blob:test');
  const revoke = vi.fn();
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL = create;
    static override revokeObjectURL = revoke;
  });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const fetcher = vi.fn(async (path: string) => {
    if (path.startsWith('/api/admin/accounts')) return Response.json({ accounts: [], total: 0 });
    if (path.endsWith('/export')) return Response.json(exported);
    if (path.endsWith('/try1')) return Response.json({ ...body, ...current });
    return Response.json(page([current], { startedAt: 100, attemptId: 'try1' }));
  });
  vi.stubGlobal('fetch', fetcher);
  try {
    render(<AdminPage profile={{ ...profile, role: 'admin' }} onHome={vi.fn()} />);
    fireEvent.click(screen.getByRole('tab', { name: 'AI 日志' }));
    for (const [label, value] of [['模型', 'test-model'], ['任务', 'speak'], ['发起方 ID', 'actor1'], ['开始时间', '2026-11-10T11:00'], ['结束时间', '2026-11-12T11:00']] as const) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    fireEvent.change(screen.getByLabelText('传输状态'), { target: { value: 'failed' } });
    fireEvent.click(screen.getByRole('button', { name: '筛选请求' }));
    await screen.findByRole('button', { name: '查看请求 try1' });
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    await waitFor(() => expect(fetcher.mock.calls.at(-1)?.[0]).toContain('afterAttemptId=try1'));
    const search = new URL(fetcher.mock.calls.at(-1)![0], 'http://local').searchParams;
    expect(Object.fromEntries(search)).toMatchObject({ actorId: 'actor1', model: 'test-model', task: 'speak', status: 'failed',
      startedFrom: String(new Date('2026-11-10T11:00').getTime()), startedTo: String(new Date('2026-11-12T11:00').getTime()), afterStartedAt: '100' });
    fireEvent.click(await screen.findByRole('button', { name: '查看请求 try1' }));
    await screen.findByText('执行已超时'); expect(screen.getAllByText('未报告')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: '下载 JSON' }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    const blob = (create.mock.calls as unknown as [[Blob]])[0][0];
    const contents = await new Promise<string>(done => { const reader = new FileReader(); reader.onload = () => done(String(reader.result)); reader.readAsText(blob); });
    expect(JSON.parse(contents)).toEqual(exported);
    expect(click).toHaveBeenCalledOnce();
    await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:test'), { timeout: 2500 });
  } finally { click.mockRestore(); }
});
it('hides the displayed body immediately when list metadata expires before a pending detail read', async () => {
  let expired = false;
  const recovered = { ...trace, parseStatus: 'interrupted' };
  let finish!: (response: Response) => void;
  const fetcher = vi.fn(async (path: string) => {
    if (path.startsWith('/api/admin/accounts')) return Response.json({ accounts: [], total: 0 });
    if (path === '/api/admin/llm-requests/try1') {
      if (!expired) return Response.json({ ...body, ...recovered });
      return new Promise<Response>(done => { finish = done; });
    }
    return Response.json(page([{ ...recovered, expired }]));
  });
  vi.stubGlobal('fetch', fetcher); vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  render(<AdminPage profile={{ ...profile, role: 'admin' }} onHome={vi.fn()} />);
  fireEvent.click(screen.getByRole('tab', { name: 'AI 日志' }));
  fireEvent.click(await screen.findByRole('button', { name: '查看请求 try1' }));
  await screen.findByText(/私有提示/);
  expect(screen.getByText('进程中断，解析结果未确认')).toBeTruthy();
  expired = true;
  await act(async () => { vi.advanceTimersByTime(3000); });
  expect(screen.queryByText(/私有提示/)).toBeNull();
  expect(screen.getByText(/调试正文已到期/)).toBeTruthy();
  await act(async () => { finish(Response.json(body)); });
  expect(screen.queryByText(/私有提示/)).toBeNull();
});

async function pollArchive() {
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
}

it.each(['pending filter', 'full first page'])('keeps validating an open attempt after it leaves the %s', async reason => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  let leftPage = false;
  let executionStatus = 'unknown';
  let expired = false;
  let forbidden = false;
  const replacement = Array.from({ length: 25 }, (_, i) => ({ ...trace, attemptId: 'new-' + i }));
  const fetcher = vi.fn(async (path: string) => {
    if (path.startsWith('/api/admin/accounts')) return Response.json({ accounts: [], total: 0 });
    const current = { ...trace, status: reason === 'pending filter' && !leftPage ? 'pending' : 'succeeded', executionStatus, expired };
    if (path === '/api/admin/llm-requests/try1') {
      if (forbidden) return Response.json({}, { status: 403 });
      return Response.json({ ...body, ...current, requestBody: expired ? null : body.requestBody });
    }
    const url = new URL(path, 'http://local');
    if (url.pathname !== '/api/admin/llm-requests') throw Error(path);
    if (!leftPage) return Response.json(page([current]));
    if (url.searchParams.get('status') === 'pending') return Response.json(page([]));
    return Response.json(page(replacement, { startedAt: 100, attemptId: 'new-24' }));
  });
  vi.stubGlobal('fetch', fetcher);
  render(<AdminPage profile={{ ...profile, role: 'admin' }} onHome={vi.fn()} />);
  fireEvent.click(screen.getByRole('tab', { name: 'AI 日志' }));
  if (reason === 'pending filter') {
    fireEvent.change(screen.getByLabelText('传输状态'), { target: { value: 'pending' } });
    fireEvent.click(screen.getByRole('button', { name: '筛选请求' }));
  }
  fireEvent.click(await screen.findByRole('button', { name: '查看请求 try1' }));
  await screen.findByText(/私有提示/);
  leftPage = true;
  for (let i = 0; i < 12; i++) await pollArchive();
  executionStatus = 'accepted';
  await pollArchive();
  expect(screen.getByText('已采纳')).toBeTruthy();

  if (reason === 'pending filter') expired = true;
  else forbidden = true;
  await pollArchive();
  expect(screen.queryByText(/私有提示/)).toBeNull();
  expect(screen.getByText(expired ? /调试正文已到期/ : /管理权限已失效/)).toBeTruthy();
  const details = () => fetcher.mock.calls.filter(([path]) => path === '/api/admin/llm-requests/try1').length;
  const reads = details();
  await pollArchive();
  expect(details()).toBe(reads);
  expect(fetcher.mock.calls.some(([path]) => path.includes('/llm-requests/new-'))).toBe(false);
});

it.each(['', 'running'])('discovers newly started games from an empty admin first page with status "%s"', async status => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  let items: (typeof game)[] = [];
  const fetcher = vi.fn(async (path: string) => {
    if (path.startsWith('/api/admin/accounts')) return Response.json({ accounts: [], total: 0 });
    return Response.json(page(items));
  });
  vi.stubGlobal('fetch', fetcher);
  render(<AdminPage profile={{ ...profile, role: 'admin' }} onHome={vi.fn()} />);
  fireEvent.click(screen.getByRole('tab', { name: '对局记录' }));
  if (status) fireEvent.change(screen.getByLabelText('对局状态'), { target: { value: status } });
  await screen.findByText(status ? '没有符合条件的对局' : '还没有对局记录');
  expect(fetcher.mock.calls.at(-1)?.[0]).toBe(status ? '/api/admin/games?status=running' : '/api/admin/games');
  items = [game];
  await pollArchive();
  expect(screen.getByRole('button', { name: /查看对局.*月下小镇/ })).toBeTruthy();
  items = [];
  await pollArchive();
  expect(screen.queryByText('月下小镇')).toBeNull();
  items = [{ ...game, gameId: 'g2', title: '次日的小镇' }];
  await pollArchive();
  expect(screen.getByText('次日的小镇')).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: '账号管理' }));
  const reads = () => fetcher.mock.calls.filter(([path]) => path.startsWith('/api/admin/games')).length;
  const previous = reads();
  await pollArchive();
  expect(reads()).toBe(previous);
});

it('receives a very late raw response for a selected cancelled attempt with unchanged metadata', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  const cancelled = { ...trace, status: 'cancelled', executionStatus: 'cancelled' };
  let raw: string | null = null;
  const fetcher = vi.fn(async (path: string) => {
    if (path.startsWith('/api/admin/accounts')) return Response.json({ accounts: [], total: 0 });
    if (path.endsWith('/try1')) return Response.json({ ...body, ...cancelled, responseBody: raw });
    return Response.json(page([cancelled, { ...cancelled, attemptId: 'try2' }]));
  });
  vi.stubGlobal('fetch', fetcher);
  render(<AdminPage profile={{ ...profile, role: 'admin' }} onHome={vi.fn()} />);
  fireEvent.click(screen.getByRole('tab', { name: 'AI 日志' }));
  fireEvent.click(await screen.findByRole('button', { name: '查看请求 try1' }));
  await screen.findByText(/私有提示/);
  for (let i = 0; i < 12; i++) await pollArchive();
  raw = '迟到的原始响应';
  await pollArchive();
  expect(screen.getByText(raw)).toBeTruthy();
  expect(fetcher.mock.calls.some(([path]) => path.endsWith('/try2'))).toBe(false);
});

it('applies mobile filter choices together and keeps the favorites scope when clearing filters', async () => {
  vi.stubGlobal('matchMedia', (media: string) => ({
    matches: media === '(max-width: 900px)', media, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  const fetcher = vi.fn(async (_path: string) => Response.json(page([mine])));
  vi.stubGlobal('fetch', fetcher);
  own();
  fireEvent.click(screen.getByRole('tab', { name: '收藏' }));
  await waitFor(() => expect(fetcher.mock.calls.at(-1)?.[0]).toContain('favorites=true'));
  const before = fetcher.mock.calls.length;
  fireEvent.click(screen.getByRole('button', { name: '筛选' }));
  fireEvent.click(screen.getByRole('button', { name: '人机混合' }));
  fireEvent.click(screen.getByRole('button', { name: '已结束' }));
  expect(fetcher).toHaveBeenCalledTimes(before);
  fireEvent.click(screen.getByRole('button', { name: '查看结果' }));
  await waitFor(() => expect(fetcher.mock.calls.at(-1)?.[0]).toContain('roster=mixed'));
  expect(fetcher.mock.calls.at(-1)?.[0]).toContain('status=finished');
  fireEvent.click(screen.getByRole('button', { name: '清除' }));
  await waitFor(() => expect(fetcher.mock.calls.at(-1)?.[0]).not.toContain('roster='));
  expect(fetcher.mock.calls.at(-1)?.[0]).toContain('favorites=true');
});

it('groups multiple games into collapsible summary rows by default and expands on click', async () => {
  const g1 = { ...trace, attemptId: 'try-g1', gameId: 'game-alpha', roomId: '1001', status: 'succeeded' as const };
  const g2 = { ...trace, attemptId: 'try-g2', gameId: 'game-beta', roomId: '1002', status: 'failed' as const };
  const fetcher = vi.fn(async (path: string) => {
    if (path.startsWith('/api/admin/accounts')) return Response.json({ accounts: [], total: 0 });
    return Response.json(page([g1, g2]));
  });
  vi.stubGlobal('fetch', fetcher);
  render(<AdminPage profile={{ ...profile, role: 'admin' }} onHome={vi.fn()} />);
  fireEvent.click(screen.getByRole('tab', { name: 'AI 日志' }));
  const alphaToggle = await screen.findByRole('button', { name: /房间 #1001/ });
  const betaToggle = screen.getByRole('button', { name: /房间 #1002/ });
  expect(document.body.textContent).not.toMatch(/game-alpha|game-beta/);
  expect(alphaToggle.getAttribute('aria-expanded')).toBe('false');
  expect(betaToggle.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('button', { name: '查看请求 try-g2' })).toBeNull();

  fireEvent.click(betaToggle);
  expect(betaToggle.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByRole('button', { name: '查看请求 try-g2' })).toBeTruthy();
});
