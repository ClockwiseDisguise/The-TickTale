// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { GameRoom } from '../../src/features/game/GameRoom';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { ChatPanel } from '../../src/features/game/panels/ChatPanel';
import { ToastViewport } from '../../src/shared/ui/ToastViewport';
import { clearToasts } from '../../src/shared/ui/useToast';
import { mockDialogMethods } from '../fixtures/dialog';
import { hostSnapshot, playerSnapshot, room, snapshotStore, targetAction } from '../fixtures/snapshots';

describe('room notices and toasts', () => {
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ frames: [], themes: [], cardBacks: [] })));
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  });
  afterEach(() => {
    cleanup();
    clearToasts();
    sessionStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
    else Reflect.deleteProperty(navigator, 'clipboard');
  });

  it('copies the room number successfully without adding a confirmation or toast', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const store = snapshotStore(playerSnapshot());
    render(<><ToastViewport /><GameRoom room={room} adapterFactory={() => store.adapter} active={false} onLeave={() => {}} onProfile={() => {}} /></>);
    const button = screen.getByRole('button', { name: `复制房间号 ${room.id}` });
    await act(async () => { fireEvent.click(button); });
    expect(writeText).toHaveBeenCalledExactlyOnceWith(room.id);
    expect(button.textContent).toContain(room.id);
    expect(button.textContent).not.toContain('已复制');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.querySelector('.toast')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('reports clipboard failures in the global viewport with a usable room number', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('denied')) } });
    const store = snapshotStore(hostSnapshot());
    const view = render(<><ToastViewport /><GameRoom room={room} adapterFactory={() => store.adapter} active={false} onLeave={() => {}} onProfile={() => {}} /></>);
    fireEvent.click(screen.getByRole('button', { name: `复制房间号 ${room.id}` }));
    const message = await screen.findByText(`复制失败，请手动复制房间号：${room.id}`);
    expect(message.closest('.toast')).toBeTruthy();
    view.rerender(<ToastViewport />);
    expect(screen.getByText(`复制失败，请手动复制房间号：${room.id}`)).toBeTruthy();
  });

  it('shows one global error for a failed command while keeping the action retryable', async () => {
    const action = { ...targetAction(), targets: ['s1', 's2'] };
    const snapshot = playerSnapshot({ myAction: action });
    const store = snapshotStore(snapshot);
    let attempts = 0;
    store.adapter.dispatch = command => {
      if (command.type !== 'submitAction') return;
      attempts++;
      return Promise.reject(new Error('本次选择发送失败')).finally(() => store.replace({ ...snapshot, network: { ...snapshot.network, commandFailure: attempts } }));
    };
    render(<><ToastViewport /><GameRoom room={{ ...room, viewer: 'player' }} adapterFactory={() => store.adapter} active={false} onLeave={() => {}} onProfile={() => {}} /></>);
    fireEvent.click(screen.getByRole('button', { name: '确认选择' }));
    const message = await screen.findByText('本次选择发送失败');
    expect(message.closest('.toast')).toBeTruthy();
    expect(document.querySelector('.remote-game-notice')).toBeNull();
    expect(screen.getAllByText('本次选择发送失败')).toHaveLength(1);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '确认选择' }).disabled).toBe(false);
  });

  it('ignores a second save before the busy snapshot arrives and allows retry after rejection', async () => {
    mockDialogMethods();
    const store = snapshotStore(hostSnapshot({ isRoomHost: true }));
    let reject!: (error: Error) => void;
    const pending = new Promise<void>((_, fail) => { reject = fail; });
    const rename = vi.fn().mockReturnValueOnce(pending);
    store.adapter.dispatch = command => { if (command.type === 'renameRoom') return rename(command.text); };
    render(<><ToastViewport /><GameRoom room={room} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} /></>);
    fireEvent.click(screen.getByRole('button', { name: '更多设置' }));
    fireEvent.click(screen.getByRole('button', { name: '房间名称' }));
    const input = screen.getByRole('textbox', { name: '房间名称' });
    fireEvent.change(input, { target: { value: '新房间名称' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(rename).toHaveBeenCalledExactlyOnceWith('新房间名称');
    await act(async () => { reject(new Error('房间名称保存失败')); });
    expect(screen.getByText('房间名称保存失败')).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(rename).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('checks the current connection when confirming an earlier room action', () => {
    mockDialogMethods();
    const snapshot = hostSnapshot({ phase: 'setup' });
    const store = snapshotStore(snapshot);
    render(<><ToastViewport /><GameRoom room={room} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} /></>);
    fireEvent.click(screen.getByRole('tab', { name: '房间管理' }));
    fireEvent.click(screen.getByRole('button', { name: '将玩家2移出座位' }));
    act(() => store.replace({ ...snapshot, network: { ...snapshot.network, connection: 'disconnected' } }));
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    expect(store.commands.some(command => command.type === 'removePlayer')).toBe(false);
    expect(screen.getByText('请等待连接恢复或上一项操作完成。')).toBeTruthy();
  });

  it('announces a discarded draft once and does not replay it for unchanged snapshots', async () => {
    const action = { ...targetAction(), targets: ['s1', 's2'] };
    const snapshot = playerSnapshot({ myAction: action });
    const props = { snapshot, host: false, begin: () => {}, send: () => true, now: 0 };
    const view = render(<><ToastViewport /><ActionCard {...props} action={action} /></>);
    const changed = { ...action, eligiblePlayers: ['s2', 's3'] };
    view.rerender(<><ToastViewport /><ActionCard {...props} action={changed} /></>);
    const message = screen.getByText('可选范围已更新，已清除失效的选择。');
    expect(message.closest('.toast')).toBeTruthy();
    act(() => clearToasts());
    expect(screen.queryByText('可选范围已更新，已清除失效的选择。')).toBeNull();
    view.rerender(<><ToastViewport /><ActionCard {...props} action={{ ...changed }} /></>);
    expect(screen.queryByText('可选范围已更新，已清除失效的选择。')).toBeNull();
  });

  it('announces adapter draft changes once per event and allows another change for the same decision', async () => {
    const snapshot = hostSnapshot();
    const store = snapshotStore(snapshot);
    render(<><ToastViewport /><GameRoom room={room} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} /></>);
    const notice = { actionId: 'decision-one', version: 1, message: '可选范围已更新，已清除失效的选择。' };
    act(() => store.replace({ ...snapshot, draftNotices: [notice] }));
    const message = screen.getByText(notice.message);
    expect(message.closest('.toast')).toBeTruthy();
    act(() => clearToasts());
    expect(screen.queryByText(notice.message)).toBeNull();
    act(() => store.replace({ ...snapshot, draftNotices: [{ ...notice }] }));
    expect(screen.queryByText(notice.message)).toBeNull();
    act(() => store.replace({ ...snapshot, draftNotices: [{ ...notice, version: 2 }] }));
    expect(screen.getByText(notice.message).closest('.toast')).toBeTruthy();
  });

  it('keeps background notices quiet and forgets versions when their decisions leave the snapshot', () => {
    const notice = { actionId: 'reused-id', version: 1, message: '草稿候选已更新' };
    const snapshot = hostSnapshot({ draftNotices: [notice] });
    const store = snapshotStore(snapshot);
    const adapterFactory = () => store.adapter;
    const workspace = (active: boolean) => <><ToastViewport /><GameRoom room={room} adapterFactory={adapterFactory}
      active={active} onLeave={() => {}} onProfile={() => {}} /></>;
    const view = render(workspace(false));
    view.rerender(workspace(true));
    expect(screen.queryByText(notice.message)).toBeNull();
    act(() => store.replace({ ...snapshot, draftNotices: [] }));
    act(() => store.replace(snapshot));
    expect(screen.getByText(notice.message)).toBeTruthy();
  });

  it('keeps a failed chat draft and reports the send failure outside the composer', async () => {
    const chat = { history: async () => ({ channel: 'public' as const, entries: [], head: 0, hasMore: false }),
      send: async () => { throw new Error('消息未发送，请重试'); }, subscribe: () => () => {} };
    render(<><ToastViewport /><ChatPanel room={room} snapshot={hostSnapshot()} chat={chat} now={0} /></>);
    const input = await screen.findByRole('textbox', { name: '发给大群聊' });
    await act(async () => {});
    fireEvent.change(input, { target: { value: '保留这条草稿' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    const message = await screen.findByText('消息未发送，请重试');
    expect(message.closest('.toast')).toBeTruthy();
    expect((input as HTMLInputElement).value).toBe('保留这条草稿');
    expect(document.querySelector('.chat-compose__feedback')).toBeNull();
  });
});

describe('network request feedback', () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('does not render a floating pending notice and still shows real request failures', () => {
    const state = hostSnapshot();
    const store = snapshotStore({ ...state, network: { ...state.network, busy: true } });
    render(<GameRoom room={room} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} />);
    expect(document.querySelector('.remote-game-notice')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    act(() => store.replace({ ...state, network: { ...state.network, error: '操作失败，请重试' } }));
    expect(screen.getByRole('alert').textContent).toContain('操作失败，请重试');
  });
});
