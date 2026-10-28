// @vitest-environment jsdom
import { useSyncExternalStore } from 'react';
import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ActionCard } from '../src/features/game/ActionCard';
import { createDemoAdapter } from '../src/features/game/demoAdapter';
import { isStoryteller } from '../src/features/game/model';
import type { GameAdapter } from '../src/features/game/model';
import type { RoomEntry } from '../src/shared/types';

const room: RoomEntry = { id: 'fortune-flow', title: '占卜师流程', viewer: 'player', demo: true, mode: 'preview', scenario: 'night', profile: { id: 'fortune-player', username: 'fortune', displayName: '占卜师玩家', email: '', createdAt: 1 } };
afterEach(() => { cleanup(); sessionStorage.clear(); });
const storageKey = (entry: RoomEntry) => `ticktale.game.v3:${entry.id}:${entry.viewer}:${entry.profile.id}`;
function transfer(adapter: GameAdapter, from: RoomEntry, to: RoomEntry) {
  // Demo rooms isolate views; copy the private service fixture to simulate delivery between clients.
  expect(adapter.getSnapshot().phase).toBe('night');
  sessionStorage.setItem(storageKey(to), sessionStorage.getItem(storageKey(from))!);
  return createDemoAdapter(to);
}
function active(adapter: GameAdapter) {
  const snapshot = adapter.getSnapshot();
  return isStoryteller(snapshot) ? snapshot.queue.find(item => ['active', 'delegated'].includes(item.status))! : snapshot.myAction!;
}
function Harness({ adapter }: { adapter: GameAdapter }) {
  const snapshot = useSyncExternalStore(adapter.subscribe, adapter.getSnapshot);
  const action = isStoryteller(snapshot) ? snapshot.queue.find(item => ['active', 'delegated'].includes(item.status))! : snapshot.myAction!;
  return <ActionCard action={action} snapshot={snapshot} host={isStoryteller(snapshot)} demo now={Date.now()} begin={request => request.complete(request.eligible.slice(0, request.count))} send={command => { adapter.dispatch(command); return true; }} />;
}
const hostRoom: RoomEntry = { ...room, viewer: 'storyteller', profile: { ...room.profile, id: 'fortune-host' } };

it('shows the storyteller a waiting state while the fortune teller chooses', () => {
  const player = createDemoAdapter(room); const host = transfer(player, room, hostRoom);
  render(<Harness adapter={host} />);
  expect(screen.getByText('等待占卜师玩家选择两名玩家…')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /选择 2 名玩家/ })).toBeNull();
  expect(screen.queryByRole('button', { name: '确认选择' })).toBeNull();
  expect(screen.queryByRole('button', { name: '发送信息' })).toBeNull();
});

it('accepts the player selection, then gives only the storyteller the answer controls', () => {
  let player = createDemoAdapter(room); const before = active(player);
  let host = transfer(player, room, hostRoom);
  expect(() => host.dispatch({ type: 'submitAction', actionId: before.id, ids: ['s2', 's3'] })).toThrow('占卜师玩家');
  expect(active(host)).toMatchObject({ stage: 'choose', targets: [] });
  const otherRoom: RoomEntry = { ...room, profile: { ...room.profile, id: 'demo-2' } };
  const other = transfer(player, room, otherRoom);
  expect(() => other.dispatch({ type: 'submitAction', actionId: before.id, ids: ['s2', 's3'] })).toThrow();
  const view = render(<Harness adapter={player} />);
  fireEvent.click(screen.getByRole('button', { name: /选择 2 名玩家/ }));
  fireEvent.click(screen.getByRole('button', { name: '确认选择' }));
  expect(active(player)).toMatchObject({ stage: 'decision', targets: ['s1', 's2'] });
  expect(screen.getByText('等待说书人发送信息…')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^是$/ })).toBeNull();
  expect(() => player.dispatch({ type: 'selectAnswer', actionId: before.id, id: 'yes' })).toThrow();
  view.unmount(); host = transfer(player, room, hostRoom);
  render(<Harness adapter={host} />);
  expect(screen.getByText(/玩家选择：1号 占卜师玩家、2号 晚钟/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /选择 2 名玩家/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^是$/ }));
  fireEvent.click(screen.getByRole('button', { name: '发送信息' }));
  player = transfer(host, hostRoom, room);
  expect(player.getSnapshot().nightInformation?.[0]).toMatchObject({ sourceRoleId: 'Fortuneteller', playerIds: ['s1', 's2'], value: true });
});

it('allows the storyteller to choose only after timeout delegation', () => {
  const player = createDemoAdapter(room); const action = active(player);
  const host = transfer(player, room, hostRoom);
  host.dispatch({ type: 'tick', now: action.deadline! + 1 });
  expect(active(host).status).toBe('delegated');
  const latePlayer = transfer(host, hostRoom, room);
  expect(() => latePlayer.dispatch({ type: 'submitAction', actionId: action.id, ids: ['s2', 's3'] })).toThrow('托管');
  const view = render(<Harness adapter={latePlayer} />);
  expect(screen.getByText('行动已超时，由说书人托管选择。')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /选择 2 名玩家/ })).toBeNull();
  view.unmount();
  host.dispatch({ type: 'submitAction', actionId: action.id, ids: ['s2', 's3'] });
  expect(active(host)).toMatchObject({ stage: 'decision', targets: ['s2', 's3'] });
});

it('keeps the host choosing controls scoped to a delegated fortune-teller action', () => {
  const player = createDemoAdapter(room); const host = transfer(player, room, hostRoom);
  host.dispatch({ type: 'tick', now: active(host).deadline! + 1 });
  render(<Harness adapter={host} />);
  fireEvent.click(screen.getByRole('button', { name: /选择 2 名玩家/ }));
  fireEvent.click(screen.getByRole('button', { name: '确认选择' }));
  expect(active(host).stage).toBe('decision');
});
