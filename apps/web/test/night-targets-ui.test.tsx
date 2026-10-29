// @vitest-environment jsdom
import { useSyncExternalStore } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ActionCard } from '../src/features/game/ActionCard';
import { GameRoom } from '../src/features/game/GameRoom';
import { createDemoAdapter } from '../src/features/game/demoAdapter';
import { isStoryteller } from '../src/features/game/model';
import type { GameAdapter } from '../src/features/game/model';
import { ReceivedNightInformation } from '../src/features/game/night/NightInformation';
import type { RoomEntry } from '../src/shared/types';

const room: RoomEntry = { id: 'target-ui', title: '夜间交互', viewer: 'player', demo: true, mode: 'preview', scenario: 'night', profile: { id: 'ui-player', username: 'ui', displayName: '旅人', email: '', createdAt: 1 } };
beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function Harness({ adapter }: { adapter: GameAdapter }) {
  const snapshot = useSyncExternalStore(adapter.subscribe, adapter.getSnapshot);
  const host = isStoryteller(snapshot);
  const action = host ? snapshot.queue.find(item => item.status === 'active') : snapshot.myAction;
  return action ? <ActionCard action={action} snapshot={snapshot} host={host} demo now={Date.now()} begin={request => request.complete(request.eligible.slice(0, request.count))} send={command => { adapter.dispatch(command); return true; }} /> : <p>已提交</p>;
}

it.each(['Monk', 'Butler', 'Poisoner'])('%s uses one circular target and submits without a verdict screen', roleId => {
  const adapter = createDemoAdapter(room); adapter.dispatch({ type: 'demoMode', id: roleId });
  render(<Harness adapter={adapter} />);
  expect((screen.getByRole('button', { name: '提交选择' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '选择一名玩家' }));
  expect(document.querySelector('.information-token.game-seat')).toBeTruthy();
  act(() => adapter.dispatch({ type: 'chat', text: '其他状态更新' }));
  expect((screen.getByRole('button', { name: '提交选择' }) as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '提交选择' }));
  expect(screen.getByText('已提交')).toBeTruthy();
  expect(screen.queryByText('等待说书人决策…')).toBeNull();
});

it('configures drunk perception through the small seat control without a setup confirmation', () => {
  render(<GameRoom room={{ ...room, viewer: 'storyteller', mode: 'created' }} onLeave={() => {}} onProfile={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: '暗流涌动5—15 人' }));
  fireEvent.click(screen.getByRole('button', { name: '添加座位' }));
  fireEvent.click(screen.getByRole('button', { name: '1号，空座位' }));
  fireEvent.click(screen.getByRole('button', { name: /^酒鬼：/ }));
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '设置1号酒鬼认知角色' }));
  expect(screen.getByText('为 1 号选择酒鬼认知角色')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /^恶魔/ }));
  expect((screen.getByRole('button', { name: /^小恶魔：/ }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /^洗衣妇：/ }));
  const perceivedRole = screen.getByRole('button', { name: '设置1号酒鬼认知角色' });
  expect(perceivedRole.getAttribute('title')).toContain('洗衣妇');
  expect(within(perceivedRole).getByText('洗衣妇')).toBeTruthy();
  expect(perceivedRole.querySelector('img')?.getAttribute('src')).toBe('/char-avatar/Washerwoman.webp');
});

it('shows separate recognition previews with send controls in queue order', () => {
  const adapter = createDemoAdapter({ ...room, viewer: 'storyteller', mode: 'created' });
  adapter.dispatch({ type: 'script', id: 'tb' }); adapter.dispatch({ type: 'fill' });
  ['Monk', 'Chef', 'Empath', 'Poisoner', 'Imp'].forEach((text, index) => adapter.dispatch({ type: 'preset', id: `s${index + 1}`, text })); adapter.dispatch({ type: 'distribute' });
  render(<Harness adapter={adapter} />);
  expect(screen.getByRole('heading', { name: '爪牙认识恶魔' })).toBeTruthy();
  expect(screen.getByText('发送给：4号 · 拾光')).toBeTruthy();
  expect(document.querySelector('.information-token.game-seat')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '发送信息' }));
  expect(screen.getByRole('heading', { name: '恶魔认识爪牙' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '发送信息' }));
  expect(screen.getByRole('heading', { name: /恶魔伪装角色/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /选择 3 个角色/ }));
  fireEvent.click(screen.getByRole('button', { name: '确认行动' }));
  expect(screen.queryByRole('button', { name: '确认生效' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '发送信息' }));
  const state = adapter.getSnapshot();
  expect(isStoryteller(state) && state.queue.find(item => item.roleId === '__bluffs')?.status).toBe('done');
});

it('keeps a delegated/demo target draft while other room updates arrive', () => {
  const adapter = createDemoAdapter({ ...room, viewer: 'storyteller' });
  render(<Harness adapter={adapter} />);
  fireEvent.click(screen.getByRole('button', { name: '演示：代玩家选择' }));
  fireEvent.click(screen.getByRole('button', { name: '选择一名玩家' }));
  act(() => adapter.dispatch({ type: 'chat', text: '另一条消息' }));
  expect((screen.getByRole('button', { name: '提交选择' }) as HTMLButtonElement).disabled).toBe(false);
});

it('labels recognition receipts and renders the three delivered bluff tokens', () => {
  render(<ReceivedNightInformation seats={[]} information={[{ id: 'evil', sourceRoleId: '__bluffs', sourceLabel: '恶魔伪装角色', round: 1, playerIds: [], roleIds: ['Monk', 'Chef', 'Empath'], text: '这三个角色不在场。' }]} />);
  expect(screen.getByText('第 1 夜 · 恶魔伪装角色')).toBeTruthy();
  expect(document.querySelectorAll('.information-token.game-seat')).toHaveLength(3);
});
