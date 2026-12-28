// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from '../../src/app/App';
import { SESSION_KEY } from '../../src/shared/session';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); sessionStorage.clear(); history.replaceState({}, '', '/'); });

it('opens feedback from the avatar and publishes and likes a role suggestion', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('BroadcastChannel', undefined);
  history.replaceState({}, '', '#about');
  const profile = { id: 'me', username: 'player', recordsVisibility: 'public', displayName: '小明', createdAt: 1, email: 'me@qq.com', role: 'user', tutorialSeen: true };
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ profile }));
  let blocked = false;
  const actions: unknown[] = [];
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    if (path === '/api/auth/me') return Response.json({ ...profile, avatar: null });
    if (path.startsWith('/api/notices')) return Response.json({ now: Date.now(), notices: [] });
    if (!path.startsWith('/api/feedback')) return Response.json({});
    if (init.method === 'POST') {
      if (blocked) return Response.json({ error: { code: 'forbidden', message: '无权限' } }, { status: 403 });
      actions.push(JSON.parse(String(init.body)));
      return Response.json({ ok: true });
    }
    return Response.json({
      pending: actions.length ? 1 : 0, limit: 3, blocked, bans: [], more: false, pageSize: 15,
      items: actions.length ? [{ id: 'a', mine: true, displayName: '小明', content: '加入新角色', kind: 'role',
        status: 'pending', createdAt: 100, liked: actions.length > 1, likes: actions.length - 1 }] : [],
    });
  });
  render(<App />);
  fireEvent.click(await screen.findByLabelText(/个人菜单/));
  fireEvent.click(screen.getByText('反馈广场'));
  expect(await screen.findByRole('heading', { name: '反馈广场' })).toBeTruthy();
  expect(location.hash).toBe('#feedback');
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(await screen.findByText('写反馈'));
  fireEvent.change(screen.getByLabelText('反馈类型'), { target: { value: 'role' } });
  fireEvent.change(screen.getByLabelText('反馈内容'), { target: { value: '加入新角色' } });
  fireEvent.click(screen.getByText('发布'));
  fireEvent.click(await screen.findByLabelText('点赞，0 赞'));
  expect(await screen.findByLabelText('取消点赞，1 赞')).toBeTruthy();
  expect(screen.queryByText('删除')).toBeNull();
  expect(actions).toEqual([{ action: 'add', kind: 'role', content: '加入新角色' }, { action: 'like', id: 'a', liked: true }]);
  fireEvent.click(screen.getByText('写反馈'));
  fireEvent.change(screen.getByLabelText('反馈内容'), { target: { value: '这是草稿' } });
  blocked = true;
  fireEvent.click(screen.getByText('发布'));
  expect((await screen.findByRole('alert')).textContent).toContain('禁止提交反馈');
  expect(screen.getByDisplayValue('这是草稿')).toBeTruthy();
  expect((screen.getByText('发布') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('返回上一页'));
  await waitFor(() => expect(location.hash).toBe('#about'));
});
