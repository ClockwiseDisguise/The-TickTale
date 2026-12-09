// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { clearRemarks, forgetFriendRemark, remarkName, replaceRemarksFromFriends, setRemarkInStore, useRemarkName, useRemarkSync } from '../../src/features/friends/remarkStore';

afterEach(() => { cleanup(); clearRemarks(); vi.unstubAllGlobals(); });

it('falls back to the real name until a remark exists', () => {
  expect(remarkName('p1', '夜行客')).toBe('夜行客');
  setRemarkInStore('me', 'p1', '老B');
  expect(remarkName('p1', '夜行客')).toBe('老B');
  expect(remarkName('p2', '夜行客')).toBe('夜行客');
  expect(remarkName(null, '夜行客')).toBe('夜行客');
});

it('rebuilds from the friend list, keeping only non-null remarks and dropping removed friends', () => {
  replaceRemarksFromFriends('me', [{ profile: { id: 'p1' }, remark: '老B' }, { profile: { id: 'p2' }, remark: null }]);
  expect(remarkName('p1', '夜行客')).toBe('老B');
  expect(remarkName('p2', '夜行客')).toBe('夜行客');
  replaceRemarksFromFriends('me', [{ profile: { id: 'p2' }, remark: '小夜' }]);
  expect(remarkName('p1', '夜行客')).toBe('夜行客');
  expect(remarkName('p2', '夜行客')).toBe('小夜');
});

it('resets the map when the signed-in account changes', () => {
  replaceRemarksFromFriends('a', [{ profile: { id: 'p1' }, remark: '老B' }]);
  expect(remarkName('p1', '夜行客')).toBe('老B');
  replaceRemarksFromFriends('b', []);
  expect(remarkName('p1', '夜行客')).toBe('夜行客');
});

it('notifies subscribed names when a remark is set or cleared', () => {
  const view = renderHook(() => useRemarkName('p1', '夜行客'));
  expect(view.result.current).toBe('夜行客');
  act(() => setRemarkInStore('me', 'p1', '老B'));
  expect(view.result.current).toBe('老B');
  act(() => setRemarkInStore('me', 'p1', null));
  expect(view.result.current).toBe('夜行客');
});

it('drops one remark when a friend is removed and ignores other accounts', () => {
  replaceRemarksFromFriends('me', [{ profile: { id: 'p1' }, remark: '老B' }, { profile: { id: 'p2' }, remark: '小夜' }]);
  forgetFriendRemark('someone-else', 'p1');
  expect(remarkName('p1', '夜行客')).toBe('老B');
  forgetFriendRemark('me', 'p1');
  expect(remarkName('p1', '夜行客')).toBe('夜行客');
  expect(remarkName('p2', '夜行客')).toBe('小夜');
});

it('hydrates the friend list once per account instead of refetching on focus or friend events', async () => {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    calls.push(path);
    if (path !== '/api/friends') throw new Error(`Unexpected request: ${path}`);
    return new Response(JSON.stringify({
      friends: [{ profile: { id: 'p1', username: 'nightowl', displayName: '夜行客', avatar: null, createdAt: 1 }, friendsSince: 1, remark: '老B', lastActiveAt: null }],
      total: 1, limit: 100,
    }));
  }));
  try {
    const first = renderHook(() => useRemarkSync('me'));
    await waitFor(() => expect(remarkName('p1', '夜行客')).toBe('老B'));
    first.unmount();
    renderHook(() => useRemarkSync('me'));
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('ticktale:friends-changed'));
    await act(async () => {});
    expect(calls.filter(path => path === '/api/friends')).toHaveLength(1);
  } finally { vi.unstubAllGlobals(); }
});
