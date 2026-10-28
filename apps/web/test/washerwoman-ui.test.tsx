// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ActionCard } from '../src/features/game/ActionCard';
import { GameRoom } from '../src/features/game/GameRoom';
import * as demo from '../src/features/game/demoAdapter';
import type { BeginSelection } from '../src/features/game/StaticPanels';
import type { NightAction } from '../src/features/game/model';
import type { RoomEntry } from '../src/shared/types';

const room: RoomEntry = { id: 'washerwoman-ui', title: '洗衣妇流程', viewer: 'player', demo: true, mode: 'preview', scenario: 'night', profile: { id: 'player', username: 'player', displayName: '旅人', email: '', createdAt: 1 } };
beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('uses three individual slots and forwards the supplied ranges without inferring role truth', () => {
  const snapshot = demo.createDemoAdapter(room).getSnapshot();
  const action: NightAction = { ...snapshot.myAction!, roleId: 'Washerwoman', mode: 'M1', stage: 'decision', informationChoice: { players: [null, null], roleId: null, eligiblePlayers: [['s2'], ['s4']], eligibleRoles: ['Monk'], ready: false } };
  const send = vi.fn(() => true); let request: Parameters<BeginSelection>[0] | undefined;
  const { rerender } = render(<ActionCard action={action} snapshot={snapshot} host begin={value => { request = value; }} send={send} now={Date.now()} />);
  expect((screen.getByRole('button', { name: '发送信息' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '选择第一名玩家' }));
  expect(request).toMatchObject({ kind: 'players', count: 1, eligible: ['s2'] });
  request!.complete(['s2']);
  expect(send).toHaveBeenCalledWith({ type: 'selectInformation', actionId: action.id, key: 'player1', id: 's2' });
  fireEvent.click(screen.getByRole('button', { name: '选择第二名玩家' }));
  expect(request?.eligible).toEqual(['s4']);
  fireEvent.click(screen.getByRole('button', { name: '选择角色' }));
  expect(request).toMatchObject({ kind: 'roles', count: 1, eligible: ['Monk'] });
  const ready = { ...action, informationChoice: { ...action.informationChoice!, players: ['s2', 's4'] as [string, string], roleId: 'Monk', ready: true } };
  rerender(<ActionCard action={ready} snapshot={snapshot} host begin={() => {}} send={send} now={Date.now()} />);
  fireEvent.click(screen.getByRole('button', { name: '发送信息' }));
  expect(send).toHaveBeenLastCalledWith({ type: 'resolve', actionId: action.id }, '信息已发送');
});

it('notifies from another tab, navigates to My Role, and retains the receipt after acknowledgement and remount', async () => {
  const adapter = demo.createDemoAdapter(room);
  adapter.dispatch({ type: 'demoMode', id: 'Washerwoman' });
  vi.spyOn(demo, 'createDemoAdapter').mockReturnValue(adapter);
  const props = { room, onLeave: () => {}, onProfile: () => {} };
  const view = render(<GameRoom {...props} />);
  fireEvent.click(screen.getByRole('tab', { name: '全局日志' }));
  act(() => adapter.dispatch({ type: 'demoResolve' }));
  expect(screen.getByRole('dialog', { name: '您已获得信息' })).toBeTruthy();
  expect(screen.getByRole('tab', { name: '全局日志' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: '去查看' }));
  expect(screen.getByRole('tab', { name: '我的角色' }).getAttribute('aria-selected')).toBe('true');
  const information = screen.getByRole('region', { name: '收到的信息' });
  expect(information.textContent).toContain('中有一人是');
  await waitFor(() => expect(document.activeElement).toBe(information));
  act(() => adapter.dispatch({ type: 'ack' }));
  expect(screen.getByRole('region', { name: '收到的信息' }).textContent).toContain('中有一人是');
  view.unmount(); render(<GameRoom {...props} />);
  expect(screen.queryByRole('dialog', { name: '您已获得信息' })).toBeNull();
  expect(screen.getByRole('region', { name: '收到的信息' }).textContent).toContain('中有一人是');
});

it('disables ineligible seats and roles, sends information and lets the local storyteller simulate acknowledgement', () => {
  const hostRoom: RoomEntry = { ...room, viewer: 'storyteller', scenario: 'setup' };
  const adapter = demo.createDemoAdapter(hostRoom);
  adapter.dispatch({ type: 'script', id: 'tb' }); adapter.dispatch({ type: 'fill' });
  ['Washerwoman', 'Empath', 'Monk', 'Poisoner', 'Imp'].forEach((text, index) => adapter.dispatch({ type: 'preset', id: `s${index + 1}`, text }));
  adapter.dispatch({ type: 'distribute' });
  for (let index = 0; index < 10; index++) {
    const state = adapter.getSnapshot(); const active = 'queue' in state ? state.queue.find(item => item.status === 'active') : undefined;
    if (!active || active.roleId === 'Washerwoman') break;
    adapter.dispatch({ type: 'skip' });
  }
  vi.spyOn(demo, 'createDemoAdapter').mockReturnValue(adapter);
  render(<GameRoom room={hostRoom} onLeave={() => {}} onProfile={() => {}} />);
  fireEvent.click(screen.getByRole('tab', { name: '能力决策' }));
  fireEvent.click(screen.getByRole('button', { name: '选择第一名玩家' }));
  fireEvent.click(screen.getByRole('button', { name: '2号，晚钟，共情者' }));
  fireEvent.click(screen.getByRole('button', { name: '选择第二名玩家' }));
  expect((screen.getByRole('button', { name: '2号，晚钟，共情者，不可选择' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '4号，拾光，投毒者' }));
  fireEvent.click(screen.getByRole('button', { name: '选择角色' }));
  expect((screen.getByRole('button', { name: /^僧侣：/ }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /^共情者：/ }));
  expect(screen.getByRole('tab', { name: '对局状态' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(screen.getAllByRole('button', { name: '发送信息' }).find(button => !(button as HTMLButtonElement).disabled)!);
  expect(screen.queryByRole('dialog', { name: '您已获得信息' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '演示：模拟玩家确认' }));
  const snapshot = adapter.getSnapshot();
  expect('queue' in snapshot && snapshot.queue.find(action => action.roleId === 'Washerwoman')?.status).toBe('done');
});
