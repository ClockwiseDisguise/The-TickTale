// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { GameRoom } from '../../src/features/game/GameRoom';
import * as network from '../../src/features/game/adapter/createRemoteAdapter';
import { hostSnapshot, playerSnapshot, snapshotStore } from '../fixtures/snapshots';
import type { RoomEntry } from '../../src/shared/types';

const room: RoomEntry = { id: 'dawn-notice', title: '黎明公告', viewer: 'storyteller', mode: 'created', profile: { id: 'dawn-host', username: 'host', displayName: '说书人', email: '', createdAt: 1 } };
beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function open() { vi.spyOn(network,'createRemoteAdapter').mockReturnValue(snapshotStore(hostSnapshot({phase:'day',eventNotice:'昨夜，无人死亡。'})).adapter); return render(<GameRoom room={room} onLeave={() => {}} onProfile={() => {}} />); }
function notice() { return within(screen.getByRole('region', { name: '对局静态展示' })).getByRole('status', { name: '黎明公告' }); }

it.each([46, 120])('fits the dawn mask to a %i px title without the old minimum height', async height => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function(this: HTMLElement) {
    return { top: 0, bottom: this.classList.contains('table-status') ? height : 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON() {} };
  });
  open();
  await waitFor(() => expect(notice().style.height).toBe(`${height + 2}px`));
  expect(notice().classList.contains('selection-banner--compact')).toBe(true);
});

it('shows dawn results inside the table overlay with a right-side acknowledgement', async () => {
  open();
  const banner = notice();
  expect(banner.textContent).toContain('昨夜，无人死亡。');
  expect(within(banner).queryByRole('button', { name: '取消' })).toBeNull();
  fireEvent.click(within(banner).getByRole('button', { name: '知道了' }));
  expect(screen.queryByRole('status', { name: '黎明公告' })).toBeNull();
  await waitFor(() => expect(banner.isConnected).toBe(false));
});

it('keeps an unacknowledged dawn notice when switching static tabs', () => {
  open();
  fireEvent.click(screen.getByRole('tab', { name: '剧本信息' }));
  expect(notice().textContent).toContain('昨夜，无人死亡。');
  expect(within(notice()).queryByRole('button', { name: '确定' })).toBeNull();
  fireEvent.click(within(notice()).getByRole('button', { name: '知道了' }));
  fireEvent.click(screen.getByRole('tab', { name: '对局状态' }));
  expect(screen.queryByRole('status', { name: '黎明公告' })).toBeNull();
});

it('announces another peaceful dawn even when its text matches the acknowledged night', async () => {
  const store = snapshotStore(hostSnapshot({phase:'day',eventNotice:'昨夜，无人死亡。'}));
  vi.spyOn(network, 'createRemoteAdapter').mockReturnValue(store.adapter);
  render(<GameRoom room={room} onLeave={() => {}} onProfile={() => {}} />);
  fireEvent.click(within(notice()).getByRole('button', { name: '知道了' }));
  await waitFor(() => expect(screen.queryByRole('status', { name: '黎明公告' })).toBeNull());
  act(() => { store.replace(hostSnapshot({phase:'day',round:2,eventNotice:'昨夜，无人死亡。'}));
  });
  expect(notice().textContent).toContain('昨夜，无人死亡。');
});

it('keeps the dawn notice pending while a real nomination selection takes precedence',async()=>{
 const store=snapshotStore(playerSnapshot({phase:'day',dayStage:'nominations',eventNotice:'昨夜，无人死亡。'}));vi.spyOn(network,'createRemoteAdapter').mockReturnValue(store.adapter);
 render(<GameRoom room={{...room,viewer:'player'}} onLeave={()=>{}} onProfile={()=>{}}/>);
 expect(notice()).toBeTruthy();
 fireEvent.click(screen.getByRole('tab',{name:'提名投票'}));
 const votePanel = within(screen.getByRole('tabpanel',{name:'提名投票'}));
 fireEvent.click(votePanel.getByRole('button',{name:'选择要提名的玩家'}));
 expect(screen.queryByRole('status',{name:'黎明公告'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:/^2号，/}));
 expect(screen.getByText(/待确定 1 \/ 1/)).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'取消'}));
 await waitFor(()=>expect(notice()).toBeTruthy());
 expect(store.commands.filter(c=>c.type!=='tick')).toEqual([]);
 fireEvent.click(votePanel.getByRole('button',{name:'选择要提名的玩家'}));
 fireEvent.click(screen.getByRole('button',{name:/^2号，/}));
 fireEvent.click(screen.getByRole('button',{name:'确定'}));
 expect(store.commands.filter(c=>c.type!=='tick')).toEqual([]);
 fireEvent.click(votePanel.getByRole('button',{name:'发起提名'}));
 expect(store.commands.filter(c=>c.type!=='tick')).toEqual([{type:'nominate',id:'s2'}]);
});
