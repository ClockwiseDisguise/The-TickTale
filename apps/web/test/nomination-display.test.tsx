// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createDemoAdapter } from '../src/features/game/demoAdapter';
import { settleDemoVote } from './vote-helpers';
import { SeatRing } from '../src/features/game/StaticPanels';
import { NominationDisplay } from '../src/features/game/NominationDisplay';
import { DecisionsPanel, VotingPanel } from '../src/features/game/GamePanels';
import type { RoomEntry } from '../src/shared/types';

const room: RoomEntry = { id: 'nomination-display', title: '投票测试', viewer: 'storyteller', demo: true, mode: 'preview', scenario: 'day', profile: { id: 'host', username: 'host', displayName: '旅人', email: '', createdAt: 1 } };
beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function game(viewer: RoomEntry['viewer'] = 'storyteller') {
  const adapter = createDemoAdapter({ ...room, viewer });
  adapter.dispatch({ type: viewer === 'storyteller' ? 'nominations' : 'demoNominations' });
  adapter.dispatch({ type: 'demoNominate', actorId: 's2', id: 's7' });
  return adapter;
}
const ringProps = { selection: null, onChoose() {}, onSeat() {}, onManage() {}, now: Date.now() };

it.each(['player', 'storyteller'] as const)('keeps the table visual-only and puts public nomination details in the sidebar for %s', viewer => {
  const adapter = game(viewer);
  const view = () => <><SeatRing {...ringProps} snapshot={adapter.getSnapshot()} /><VotingPanel snapshot={adapter.getSnapshot()} room={{ ...room, viewer }} now={Date.now()} begin={() => {}} send={() => true} /></>;
  const { container, rerender } = render(view());
  const display = screen.getByRole('region', { name: '提名投票进程' });
  expect(display.textContent).toContain('2号');
  expect(display.textContent).toContain('7号');
  expect(container.querySelector('.nomination-display')!.textContent).toBe('');
  adapter.dispatch({ type: 'demoStartVote' });
  settleDemoVote(adapter, true);
  settleDemoVote(adapter, false);
  rerender(view());
  expect(display.textContent).toContain('1 票');
  expect(display.textContent).toContain('3号');
  expect(screen.getByLabelText('已确认：举手')).toBeTruthy();
  expect(screen.getByLabelText('已确认：未举手')).toBeTruthy();
  expect(screen.getByRole('region', { name: '提名投票进程' })).toBe(display);
  expect(container.querySelector('.nomination-display')!.textContent).toBe('');
});

it('rotates clockwise across seat one and clears the overlay at night', () => {
  const adapter = game();
  const { container, rerender } = render(<SeatRing {...ringProps} snapshot={adapter.getSnapshot()} />);
  adapter.dispatch({ type: 'startVote' });
  rerender(<SeatRing {...ringProps} snapshot={adapter.getSnapshot()} />);
  const hand = container.querySelector<SVGElement>('.nomination-hand--target')!;
  expect(hand.style.transform).toBe('rotate(360deg)');
  settleDemoVote(adapter, false);
  rerender(<SeatRing {...ringProps} snapshot={adapter.getSnapshot()} />);
  expect(parseFloat(hand.style.transform.slice(7))).toBeGreaterThan(360);
  rerender(<SeatRing {...ringProps} snapshot={{ ...adapter.getSnapshot(), phase: 'night' }} />);
  expect(container.querySelector('.nomination-display')).toBeNull();
});

it('keeps the final tally after the nomination clears and resets it for a new nomination', () => {
  const adapter = game();
  adapter.dispatch({ type: 'startVote' });
  for (let i = 0; i < 7; i++) settleDemoVote(adapter, i < 4);
  const view = () => <VotingPanel snapshot={adapter.getSnapshot()} room={room} now={Date.now()} begin={() => {}} send={() => true} />;
  const { rerender } = render(view());
  const frame = screen.getByRole('region', { name: '提名投票进程' });
  expect(frame.textContent).toContain('4 票');
  expect(screen.getByRole('status', { name: '当前处决候选' }).textContent).toContain('暂列处决候选');
  adapter.dispatch({ type: 'demoNominate', actorId: 's3', id: 's4' });
  rerender(view());
  expect(screen.getByRole('region', { name: '提名投票进程' })).toBe(frame);
  expect(within(frame).getByLabelText('本轮票数').textContent).toContain('0 票');
});

it('keeps both hands and their final orientation when voting settles, including after refresh', () => {
  const adapter = game();
  adapter.dispatch({ type: 'startVote' });
  const view = () => <SeatRing {...ringProps} snapshot={adapter.getSnapshot()} />;
  const { container, rerender, unmount } = render(view());
  const actor = container.querySelector<SVGElement>('.nomination-hand--actor')!;
  const target = container.querySelector<SVGElement>('.nomination-hand--target')!;
  for (let i = 0; i < 6; i++) { settleDemoVote(adapter, false); rerender(view()); }
  const finalAngle = target.style.transform;
  settleDemoVote(adapter, false);
  rerender(view());
  expect(adapter.getSnapshot().nomination).toBeUndefined();
  expect(adapter.getSnapshot().voteResults.at(-1)).toMatchObject({ actorId: 's2', targetId: 's7' });
  expect(container.querySelector('.nomination-hand--actor')).toBe(actor);
  expect(container.querySelector('.nomination-hand--target')).toBe(target);
  expect(target.style.transform).toBe(finalAngle);
  adapter.dispatch({ type: 'endNominations' });
  adapter.dispatch({ type: 'execute', yes: false });
  rerender(view());
  expect(adapter.getSnapshot().dayStage).toBe('complete');
  expect(container.querySelector('.nomination-hand--actor')).toBe(actor);
  expect(container.querySelector('.nomination-hand--target')).toBe(target);
  unmount();
  const refreshed = render(view());
  expect(refreshed.container.querySelector<SVGElement>('.nomination-hand--actor')!.style.transform).toBe(actor.style.transform);
  const next = adapter.getSnapshot();
  next.dayStage = 'debate';
  next.nomination = { actorId: 's3', targetId: 's4', order: [], cursor: 0, votes: {} };
  refreshed.rerender(<SeatRing {...ringProps} snapshot={next} />);
  expect(refreshed.container.querySelector<SVGElement>('.nomination-hand--actor')!.style.transform).not.toBe(actor.style.transform);
});

it('retains the recorded nominator for an older completed-vote snapshot', () => {
  const adapter = game();
  adapter.dispatch({ type: 'startVote' });
  for (let i = 0; i < 7; i++) settleDemoVote(adapter, false);
  const snapshot = adapter.getSnapshot();
  snapshot.voteResults = [{ targetId: 's7', votes: 0 }];
  const { container } = render(<SeatRing {...ringProps} snapshot={snapshot} />);
  const actor = container.querySelector<SVGElement>('.nomination-hand--actor');
  expect(actor).not.toBeNull();
  expect(parseFloat(actor!.style.transform.slice(7))).toBeCloseTo(360 / 7);
});

it('finishes at the nominee when the last active-voter update is skipped', () => {
  const adapter = game();
  adapter.dispatch({ type: 'startVote' });
  const view = () => <SeatRing {...ringProps} snapshot={adapter.getSnapshot()} />;
  const { container, rerender } = render(view());
  for (let i = 0; i < 5; i++) settleDemoVote(adapter, false);
  rerender(view());
  const hand = container.querySelector<SVGElement>('.nomination-hand--target')!;
  const penultimateAngle = parseFloat(hand.style.transform.slice(7));
  // Coalesced updates: the component never sees the final active voter.
  settleDemoVote(adapter, false);
  settleDemoVote(adapter, false);
  rerender(view());
  expect(container.querySelector('.nomination-hand--target')).toBe(hand);
  const settledAngle = parseFloat(hand.style.transform.slice(7));
  expect(settledAngle).toBeGreaterThan(penultimateAngle);
  expect(settledAngle).toBeCloseTo(720 - 360 / 7);
});

it.each([
  { radius: 100, seatSize: 60, tipY: -76 },
  { radius: 70, seatSize: 24, tipY: -60.4 },
])('stops the long tip just inside the portrait edge for $seatSize px seats', ({ radius, seatSize, tipY }) => {
  const snapshot = game().getSnapshot();
  snapshot.seats = snapshot.seats.slice(0, 4);
  snapshot.nomination = { actorId: 's2', targetId: 's1', order: [], cursor: 0, votes: {} };
  const layout = {
    width: 300, height: 300, seatSize, labelWidth: 60, labelHeight: 28, nameFont: 12, roleFont: 12, dense: false,
    positions: [{ x: 150, y: 150 - radius }, { x: 150 + radius, y: 150 }, { x: 150, y: 150 + radius }, { x: 150 - radius, y: 150 }].map(point => ({ ...point, labelX: 0, labelY: 0 })),
  };
  const { container } = render(<NominationDisplay snapshot={snapshot} layout={layout} />);
  const hand = container.querySelector('.nomination-hand--target image')!;
  // The official long PNG's visible tip is y=4 on its 832px canvas.
  const renderedTip = Number(hand.getAttribute('y')) + Number(hand.getAttribute('height')) * 4 / 832;
  expect(renderedTip).toBeCloseTo(tipY);
  expect(-renderedTip).toBeLessThan(radius);
  const short = container.querySelector('.nomination-hand--actor image')!;
  const shortTip = Number(short.getAttribute('y')) + Number(short.getAttribute('height')) * 92 / 832;
  expect(shortTip / renderedTip).toBeCloseTo(.76);
  expect(Number(hand.getAttribute('y')) + Number(hand.getAttribute('height')) / 2).toBeCloseTo(0);
  expect(Number(short.getAttribute('y')) + Number(short.getAttribute('height')) / 2).toBeCloseTo(0);
});

it('keeps execution controls inside the same sidebar frame and preserves confirmation', () => {
  const adapter = game();
  adapter.dispatch({ type: 'startVote' });
  for (let i = 0; i < 7; i++) settleDemoVote(adapter, i < 4);
  const send = (command: Parameters<typeof adapter.dispatch>[0]) => { adapter.dispatch(command); return true; };
  let confirmed: (() => void) | undefined;
  const props = { room, now: Date.now(), begin() {}, send, confirm: (_title: string, _body: string, action: () => void) => { confirmed = action; } };
  const { rerender } = render(<DecisionsPanel {...props} snapshot={adapter.getSnapshot()} />);
  const frame = screen.getByRole('region', { name: '提名投票进程' });
  adapter.dispatch({ type: 'endNominations' });
  rerender(<DecisionsPanel {...props} snapshot={adapter.getSnapshot()} />);
  expect(screen.getByRole('region', { name: '提名投票进程' })).toBe(frame);
  fireEvent.click(within(frame).getByRole('button', { name: '处决，死亡' }));
  expect(adapter.getSnapshot().seats.find(seat => seat.id === 's7')!.alive).toBe(true);
  expect(confirmed).toBeTypeOf('function');
  confirmed!();
  expect(adapter.getSnapshot().seats.find(seat => seat.id === 's7')!.alive).toBe(false);
});

it('gives the storyteller stage controls without a player ballot', () => {
  const adapter = game();
  render(<VotingPanel snapshot={adapter.getSnapshot()} room={room} now={Date.now()} begin={() => {}} send={command => { adapter.dispatch(command); return true; }} />);
  expect(screen.queryByRole('button', { name: '发起提名' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '结束对话，进入投票' }));
  expect(adapter.getSnapshot().dayStage).toBe('vote');
});

it('requires a player to opt in before spending a death vote and disables voting while paused', () => {
  const adapter = game('player');
  adapter.dispatch({ type: 'demoStartVote' });
  const snapshot = adapter.getSnapshot();
  snapshot.seats[0]!.alive = false;
  const send = vi.fn(() => true);
  const props = { snapshot, room: { ...room, viewer: 'player' as const }, now: Date.now(), begin() {}, send };
  const { rerender } = render(<VotingPanel {...props} />);
  const vote = screen.getByRole('button', { name: '举手' }) as HTMLButtonElement;
  expect(vote.disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox', { name: '使用死亡票（确认举手时消耗）' }));
  expect(vote.disabled).toBe(false);
  rerender(<VotingPanel {...props} snapshot={{ ...snapshot, paused: true }} />);
  expect(vote.disabled).toBe(true);
  expect((screen.getByRole('button', { name: '放下' }) as HTMLButtonElement).disabled).toBe(true);
});
