// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import * as demo from '../src/features/game/demoAdapter';
import { GameRoom } from '../src/features/game/GameRoom';
import { ActionCard } from '../src/features/game/ActionCard';
import { isStoryteller } from '../src/features/game/model';
import type { GameAdapter } from '../src/features/game/model';
import type { RoomEntry } from '../src/shared/types';

const hostRoom: RoomEntry = { id: 'spy-flow', title: '间谍流程', viewer: 'storyteller', demo: true, mode: 'preview', scenario: 'setup', profile: { id: 'host', username: 'host', displayName: '说书人', email: '', createdAt: 1 } };
const playerRoom: RoomEntry = { ...hostRoom, viewer: 'player', profile: { ...hostRoom.profile, id: 'demo-5' } };
const key = (room: RoomEntry) => `ticktale.game.v3:${room.id}:${room.viewer}:${room.profile.id}`;
function transfer(from = hostRoom, to = playerRoom) {
  sessionStorage.setItem(key(to), sessionStorage.getItem(key(from))!);
  return demo.createDemoAdapter(to);
}
function current(adapter: GameAdapter) {
  const snapshot = adapter.getSnapshot();
  return isStoryteller(snapshot) ? snapshot.queue.find(action => ['active', 'delegated'].includes(action.status))! : snapshot.myAction!;
}
function setup() {
  const adapter = demo.createDemoAdapter(hostRoom);
  adapter.dispatch({ type: 'script', id: 'tb' }); adapter.dispatch({ type: 'addSeat' }); adapter.dispatch({ type: 'fill' });
  ['Drunk', 'Monk', 'Soldier', 'Mayor', 'Spy', 'Imp'].forEach((role, index) => adapter.dispatch({ type: 'preset', id: adapter.getSnapshot().seats[index]!.id, text: role }));
  adapter.dispatch({ type: 'presetDrunkRole', id: 's1', text: 'Washerwoman' }); adapter.dispatch({ type: 'distribute' });
  while (current(adapter).roleId !== 'Spy') adapter.dispatch({ type: 'skip' });
  adapter.dispatch({ type: 'changeState', id: 's2', key: 'poisoned' });
  adapter.dispatch({ type: 'privateInfo', id: 's2', text: '批准前的私密记录' });
  return adapter;
}
beforeEach(() => {
  sessionStorage.clear(); vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-28T12:00:00Z'));
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

it('only grants the acting spy a timed grimoire and a frozen copy of this round’s global logs after approval', () => {
  const host = setup(); let player = transfer();
  expect(player.getSnapshot()).not.toHaveProperty('grimoire');
  expect(player.getSnapshot().logs.some(log => log.text.includes('批准前的私密记录'))).toBe(false);
  expect(() => player.dispatch({ type: 'resolve' })).toThrow();
  expect(() => player.dispatch({ type: 'demoResolve' })).toThrow();
  vi.advanceTimersByTime(5000); host.dispatch({ type: 'resolve', actionId: current(host).id });
  player = transfer();
  expect(player.getSnapshot()).toMatchObject({ grimoire: { expiresAt: Date.now() + 45000, secretSeats: expect.arrayContaining([expect.objectContaining({ id: 's1', trueRole: 'Drunk', perceivedRole: 'Washerwoman' })]) } });
  expect(player.getSnapshot().logs.some(log => log.text.includes('批准前的私密记录'))).toBe(true);
  expect(player.getSnapshot()).not.toHaveProperty('secretSeats');
  expect(player.getSnapshot().myAction).not.toHaveProperty('grimoire');
  host.dispatch({ type: 'privateInfo', id: 's2', text: '批准后的私密记录' });
  player = transfer();
  expect(player.getSnapshot().logs.some(log => log.text.includes('批准后的私密记录'))).toBe(false);
  for (const otherRoom of [{ ...playerRoom, profile: { ...playerRoom.profile, id: 'demo-2' } }, { ...playerRoom, viewer: 'spectator' as const }]) {
    const other = transfer(hostRoom, otherRoom).getSnapshot();
    expect(other).not.toHaveProperty('grimoire');
    expect(other.logs.some(log => log.text.includes('批准前的私密记录'))).toBe(otherRoom.viewer === 'player');
  }
  vi.advanceTimersByTime(45000); player.dispatch({ type: 'tick' });
  expect(player.getSnapshot()).not.toHaveProperty('grimoire');
  expect(player.getSnapshot().logs.some(log => log.text.includes('批准前的私密记录'))).toBe(true);
  expect(demo.createDemoAdapter(playerRoom).getSnapshot()).not.toHaveProperty('grimoire');
});

it('offers approval to the storyteller instead of sending a permanent text grimoire', () => {
  const adapter = setup(); const snapshot = adapter.getSnapshot();
  render(<ActionCard action={current(adapter)} snapshot={snapshot} host now={Date.now()} begin={() => {}} send={command => { adapter.dispatch(command); return true; }} />);
  fireEvent.click(screen.getByRole('button', { name: '批准查看魔典' }));
  expect(current(adapter)).toMatchObject({ stage: 'information', deadline: Date.now() + 45000 });
});

it('toggles the actual seat panel, preserves player controls, and restores and disables viewing at timeout', () => {
  const host = setup(); host.dispatch({ type: 'resolve' });
  const player = transfer(); vi.spyOn(demo, 'createDemoAdapter').mockReturnValue(player);
  render(<GameRoom room={playerRoom} onLeave={() => {}} onProfile={() => {}} />);
  const panel = () => within(screen.getByRole('region', { name: '对局静态展示' }));
  expect(panel().queryByRole('button', { name: /1号，雾灯，酒鬼/ })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '剧本信息' }));
  fireEvent.click(screen.getByRole('button', { name: '查看魔典' }));
  expect(panel().getByRole('button', { name: /1号，雾灯，酒鬼/ })).toBeTruthy();
  expect(panel().getByRole('img', { name: '1号酒鬼认知角色：洗衣妇' })).toBeTruthy();
  expect(panel().getByText('毒')).toBeTruthy();
  expect(screen.queryByRole('tab', { name: '对局设置' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '收起魔典' }));
  expect(panel().queryByRole('button', { name: /1号，雾灯，酒鬼/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查看魔典' }));
  act(() => { vi.advanceTimersByTime(45000); });
  expect(panel().queryByRole('button', { name: /1号，雾灯，酒鬼/ })).toBeNull();
  expect((screen.getByRole('button', { name: '查看魔典' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('tab', { name: '全局日志' }));
  expect(screen.getByText('说书人向你发送信息：批准前的私密记录')).toBeTruthy();
});

it('keeps viewing disabled before approval and clears the view when the action ends early', () => {
  const host = setup(); let player = transfer();
  const factory = vi.spyOn(demo, 'createDemoAdapter').mockReturnValue(player);
  const view = render(<GameRoom room={playerRoom} onLeave={() => {}} onProfile={() => {}} />);
  expect((screen.getByRole('button', { name: '查看魔典' }) as HTMLButtonElement).disabled).toBe(true);
  view.unmount(); factory.mockRestore(); host.dispatch({ type: 'resolve' }); player = transfer();
  vi.spyOn(demo, 'createDemoAdapter').mockReturnValue(player);
  render(<GameRoom room={playerRoom} onLeave={() => {}} onProfile={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: '查看魔典' }));
  act(() => { player.dispatch({ type: 'ack' }); });
  expect(screen.queryByRole('button', { name: /1号，雾灯，酒鬼/ })).toBeNull();
  expect((screen.getByRole('button', { name: '查看魔典' }) as HTMLButtonElement).disabled).toBe(true);
});

it('does not restore expired access without a tick and requires fresh approval for legacy text snapshots', () => {
  const host = setup(); host.dispatch({ type: 'resolve' });
  vi.advanceTimersByTime(45001);
  expect(transfer().getSnapshot()).not.toHaveProperty('grimoire');
  const legacy = JSON.parse(sessionStorage.getItem(key(hostRoom))!);
  delete legacy.spyGrimoire;
  const action = legacy.queue.find((item: { roleId: string }) => item.roleId === 'Spy');
  action.deadline = undefined; action.grimoire = [{ seat: 1, name: '雾灯', role: '酒鬼', faction: 'good', states: ['醉酒'] }];
  sessionStorage.setItem(key(hostRoom), JSON.stringify(legacy));
  const restored = demo.createDemoAdapter(hostRoom);
  expect(current(restored).stage).toBe('decision');
  expect(current(restored)).not.toHaveProperty('grimoire');
});

it('freezes the viewing window while paused and resumes only the remaining duration', () => {
  const host = setup(); host.dispatch({ type: 'resolve' });
  vi.advanceTimersByTime(15000); host.dispatch({ type: 'toggleConnection' });
  vi.advanceTimersByTime(60000); host.dispatch({ type: 'tick' });
  expect(transfer().getSnapshot()).toHaveProperty('grimoire');
  host.dispatch({ type: 'toggleConnection' });
  expect(transfer().getSnapshot()).toMatchObject({ grimoire: { expiresAt: Date.now() + 30000 } });
  vi.advanceTimersByTime(30000); host.dispatch({ type: 'tick' });
  expect(transfer().getSnapshot()).not.toHaveProperty('grimoire');
});

it('cannot revive an already expired grimoire by pausing before the next tick', () => {
  const host = setup(); host.dispatch({ type: 'resolve' });
  vi.advanceTimersByTime(45001); host.dispatch({ type: 'toggleConnection' });
  expect(transfer().getSnapshot()).not.toHaveProperty('grimoire');
});
