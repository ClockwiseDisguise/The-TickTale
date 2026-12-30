// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mockDialogMethods } from '../fixtures/dialog';
import { profile } from '../fixtures/snapshots';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FeedbackSquare } from '../../src/features/feedback/FeedbackSquare';
import { App } from '../../src/app/App';
import { SESSION_KEY } from '../../src/shared/session';

beforeEach(mockDialogMethods);
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); sessionStorage.clear(); history.replaceState({}, '', '/'); });

it('keeps the role suggestion destination when asking visitors to sign in', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('BroadcastChannel', undefined);
  vi.stubGlobal('fetch', async () => Response.json({}, { status: 401 }));
  history.replaceState({}, '', '#feedback/role');
  render(<App />);
  await waitFor(() => expect(location.hash).toBe('#login'));
  expect(history.state.authTarget).toBe('#feedback/role');
});

it('opens a role suggestion from the wiki without publishing it', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('BroadcastChannel', undefined);
  history.replaceState({}, '', '#wiki');
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ profile }));
  const requests = vi.fn(async (path: string, _init?: RequestInit) => {
    if (path === '/api/auth/me') return Response.json({ ...profile, avatar: null });
    if (path.startsWith('/api/notices')) return Response.json({ now: Date.now(), notices: [] });
    return Response.json({ items: [], pending: 0, limit: 3, blocked: false });
  });
  vi.stubGlobal('fetch', requests);
  render(<App />);
  fireEvent.click(await screen.findByText('去反馈广场建议添加角色', {}, { timeout: 4000 }));
  expect(location.hash).toBe('#feedback/role');
  expect((await screen.findByLabelText('反馈类型') as HTMLSelectElement).value).toBe('role');
  expect(requests.mock.calls.some(([path, init]) => path.startsWith('/api/feedback') && init?.method === 'POST')).toBe(false);
});

it('skips unchanged cards while drafting, voting and selecting a moderation target', async () => {
  const items = Array.from({ length: 15 }, (_, i) => ({
    id: String(i), userId: String(i), displayName: '玩家' + i, kind: 'bug', status: 'pending',
    content: '反馈' + i, createdAt: i + 1, likes: i, liked: false,
  }));
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json({ items, pending: 0, limit: 3, bans: [{ userId: '0', displayName: '玩家0' }] }))
    .mockResolvedValueOnce(Response.json({ liked: true, likes: 2 })));
  // format 在运行时是 getter，TypeScript 将它声明为方法。
  const prototype: { readonly format: unknown } = Intl.DateTimeFormat.prototype;
  const dates = vi.spyOn(prototype, 'format', 'get');
  render(<FeedbackSquare admin onHome={() => {}} />);
  await screen.findByText('反馈14');
  expect(dates).toHaveBeenCalledTimes(15);
  dates.mockClear();
  fireEvent.click(screen.getByText('写反馈'));
  fireEvent.change(screen.getByLabelText('反馈内容'), { target: { value: '草稿' } });
  expect(screen.getByRole('dialog', { name: '写反馈' })).toBeTruthy();
  fireEvent.click(screen.getByLabelText('关闭弹窗'));
  fireEvent.click(screen.getAllByLabelText('编辑')[0]!);
  expect(screen.getByDisplayValue('反馈0')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('反馈内容'), { target: { value: '未保存' } });
  fireEvent.click(screen.getByText('取消'));
  expect(screen.getByText('反馈0')).toBeTruthy();
  fireEvent.click(screen.getByText('写反馈'));
  expect(screen.getByDisplayValue('草稿')).toBeTruthy();
  fireEvent.click(screen.getByText('取消'));
  expect(dates).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText('点赞，1 赞'));
  await screen.findByLabelText('取消点赞，2 赞');
  expect(dates).toHaveBeenCalledTimes(2);
  expect(screen.getAllByLabelText('禁止该用户反馈')).toHaveLength(14);
  fireEvent.click(screen.getAllByLabelText('禁止该用户反馈')[0]!);
  expect(screen.getByText('禁止「玩家1」继续提交反馈？')).toBeTruthy();
  expect(screen.queryByLabelText('取消点赞，2 赞')).toBeNull();
  fireEvent.click(screen.getByText('取消'));
  expect(screen.getByLabelText('取消点赞，2 赞')).toBeTruthy();
  expect(dates).toHaveBeenCalledTimes(3);
});

it('lets an author edit and confirm deletion only on their own card', async () => {
  const own = { id: 'a', mine: true, kind: 'bug', content: '原文', status: 'needsInfo', createdAt: 1, likes: 2 };
  const other = { ...own, id: 'b', mine: false, content: '别人' };
  const actions: unknown[] = [];
  vi.stubGlobal('fetch', async (_path: string, init: RequestInit) => {
    if (init.method === 'POST') {
      actions.push(JSON.parse(String(init.body)));
      return Response.json({ ok: true });
    }
    const items = actions.length === 2 ? [other] : [actions.length ? { ...own, content: '新内容' } : own, other];
    return Response.json({ items, pending: 3, limit: 3, bans: [] });
  });
  render(<FeedbackSquare admin={false} onHome={() => {}} />);
  fireEvent.click(await screen.findByLabelText('编辑'));
  expect(screen.getByRole('dialog', { name: '编辑反馈' })).toBeTruthy();
  const field = screen.getByLabelText('反馈内容') as HTMLTextAreaElement;
  expect(field.value).toBe('原文');
  fireEvent.change(field, { target: { value: '新内容' } });
  fireEvent.click(screen.getByText('保存'));
  await screen.findByText('新内容');
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByLabelText('删除'));
  expect(actions).toEqual([{ action: 'edit', id: 'a', kind: 'bug', content: '新内容' }]);
  expect(screen.queryByLabelText('编辑')).toBeNull();
  fireEvent.click(screen.getByText('确认'));
  await waitFor(() => expect(screen.queryByText('新内容')).toBeNull());
  expect(actions[1]).toEqual({ action: 'remove', id: 'a' });
  expect(screen.queryByLabelText('编辑')).toBeNull();
  expect(screen.queryByLabelText('删除')).toBeNull();
});

it('combines filters with sorting across lists and resets the cursor', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const paths: string[] = [];
  vi.stubGlobal('fetch', async (path: string) => {
    paths.push(path);
    return Response.json({
      pending: 0, limit: 3, next: '123:a:1',
      items: [{ id: 'a', kind: 'bug', status: 'done', content: path, createdAt: 123, likes: 1, liked: false }],
    });
  });
  render(<FeedbackSquare admin={false} onHome={() => {}} />);
  const change = async (label: string, value: string, query: string) => {
    fireEvent.change(await screen.findByLabelText(label), { target: { value } });
    await screen.findByText('/api/feedback?mine=0' + query);
  };
  await change('筛选反馈类型', 'bug', '&kind=bug');
  await change('筛选处理状态', 'done', '&kind=bug&status=done');
  const query = '&kind=bug&status=done&sort=likes';
  await change('反馈排序', 'likes', query);
  fireEvent.click(screen.getByText('下一页'));
  await screen.findByText('/api/feedback?mine=0' + query + '&before=123%3Aa%3A1');
  fireEvent.click(screen.getByText('我的'));
  await screen.findByText('/api/feedback?mine=1' + query);
  fireEvent.click(screen.getByText('重置'));
  await screen.findByText('/api/feedback?mine=1');
  expect(paths).toHaveLength(7);
});

it('opens feedback from the avatar and publishes and likes a role suggestion', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('BroadcastChannel', undefined);
  history.replaceState({}, '', '#about');
  const profile = { id: 'me', username: 'player', recordsVisibility: 'public', displayName: '小明', createdAt: 1, email: 'me@qq.com', role: 'user', tutorialSeen: true };
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ profile }));
  let blocked = false;
  let reads = 0;
  const actions: unknown[] = [];
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    if (path === '/api/auth/me') return Response.json({ ...profile, avatar: null });
    if (path.startsWith('/api/notices')) return Response.json({ now: Date.now(), notices: [] });
    if (!path.startsWith('/api/feedback')) return Response.json({});
    if (init.method === 'POST') {
      if (blocked) return Response.json({ error: { code: 'forbidden', message: '无权限' } }, { status: 403 });
      actions.push(JSON.parse(String(init.body)));
      return Response.json(actions.length === 2 ? { ok: true, liked: true, likes: 7 } : { ok: true });
    }
    reads++;
    return Response.json({
      pending: actions.length ? 1 : 0, limit: 3, blocked, bans: [], more: false, pageSize: 15,
      items: actions.length ? [{ id: 'a', mine: true, displayName: '小明', content: '加入新角色', kind: 'role',
        status: 'pending', createdAt: 100, liked: actions.length > 1, likes: actions.length - 1 }] : [],
    });
  });
  render(<App />);
  fireEvent.click(await screen.findByLabelText(/个人菜单/, {}, { timeout: 4000 }));
  fireEvent.click(screen.getByText('反馈广场'));
  expect(await screen.findByRole('heading', { name: '反馈广场' })).toBeTruthy();
  expect(location.hash).toBe('#feedback');
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(await screen.findByText('写反馈'));
  fireEvent.change(screen.getByLabelText('反馈类型'), { target: { value: 'role' } });
  fireEvent.change(screen.getByLabelText('反馈内容'), { target: { value: '加入新角色' } });
  fireEvent.click(screen.getByText('发布'));
  fireEvent.click(await screen.findByLabelText('点赞，0 赞'));
  expect(await screen.findByLabelText('取消点赞，7 赞')).toBeTruthy();
  expect(reads).toBe(2);
  expect(screen.getByRole('button', { name: '删除' })).toBeTruthy();
  expect(actions).toEqual([{ action: 'add', kind: 'role', content: '加入新角色' }, { action: 'like', id: 'a', liked: true }]);
  fireEvent.click(screen.getByText('写反馈'));
  fireEvent.change(screen.getByLabelText('反馈内容'), { target: { value: '这是草稿' } });
  blocked = true;
  fireEvent.click(screen.getByText('发布'));
  expect((await screen.findByRole('alert')).textContent).toContain('禁止提交反馈');
  expect(screen.getByDisplayValue('这是草稿')).toBeTruthy();
  expect((screen.getByText('发布') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByText('取消'));
  fireEvent.click(screen.getByLabelText('返回上一页'));
  await waitFor(() => expect(location.hash).toBe('#about'));
});

it('keeps the publication confirmation when reloading fails', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ items: [], pending: 0, limit: 3 }))
    .mockResolvedValueOnce(Response.json({ ok: true }))
    .mockRejectedValueOnce(new Error('offline'));
  vi.stubGlobal('fetch', fetch);
  render(<FeedbackSquare admin={false} onHome={() => {}} />);
  fireEvent.click(await screen.findByText('写反馈'));
  fireEvent.change(screen.getByLabelText('反馈内容'), { target: { value: '反馈' } });
  fireEvent.click(screen.getByText('发布'));
  expect((await screen.findByRole('alert')).textContent).toContain('加载失败');
  expect(screen.getByRole('status').textContent).toContain('已发布');
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('uses the last item cursor and resets it when switching lists', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const fetch = vi.fn(async (path: string) => {
    const id = path.includes('before=') ? 'older' : 'newer';
    return Response.json({
      pending: 0, limit: 3, next: id === 'newer' ? '123:a' : null,
      items: [{ id, kind: 'role', status: 'pending', content: id, createdAt: 123, likes: 0, liked: false }],
    });
  });
  vi.stubGlobal('fetch', fetch);
  render(<FeedbackSquare admin={false} onHome={() => {}} />);
  fireEvent.click(await screen.findByText('下一页'));
  await screen.findByText('older');
  fireEvent.click(screen.getByText('上一页'));
  await screen.findByText('newer');
  fireEvent.click(screen.getByText('下一页'));
  await screen.findByText('older');
  fireEvent.click(screen.getByText('我的'));
  await screen.findByText('newer');
  expect(fetch.mock.calls.map(([path]) => path)).toEqual([
    '/api/feedback?mine=0', '/api/feedback?mine=0&before=123%3Aa',
    '/api/feedback?mine=0', '/api/feedback?mine=0&before=123%3Aa', '/api/feedback?mine=1',
  ]);
});
