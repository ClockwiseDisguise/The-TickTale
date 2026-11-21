// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { GameRoom } from '../../src/features/game/GameRoom';
import { journalSeats } from '../../src/features/game/journal/journalSeats';
import { journalEntry, journalSummaryTexts } from '../fixtures/journal';
import { playerSnapshot, room, snapshotStore } from '../fixtures/snapshots';

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function finished() {
  const snapshot = playerSnapshot({ phase: 'finished', gameId: 'review-game', winner: 'good', winnerReason: '所有恶魔均已死亡', round: 2 });
  snapshot.seats = snapshot.seats.map((seat, index) => ({ ...seat, revealedRole: index === 0 ? 'Drunk' : index === 6 ? 'Imp' : 'Empath',
    perceivedReveal: index === 0 ? 'Empath' : undefined, revealedFaction: index === 6 ? 'evil' : 'good', alive: index !== 6 }));
  snapshot.journal = [
    journalEntry(1, { type: 'action.started', role: 'empath', sourceRole: 'drunk', abilityKey: 'information', mode: 'simulated' }, { actorSeat: 1, actionId: 'a1' }),
    journalEntry(2, { type: 'information.received', recipientSeat: 1, channel: 'ability', displayRole: 'empath', actualMessage: { type: 'evilNeighborCount', count: 0 } }, { actorSeat: 1, actionId: 'a1' }),
    journalEntry(3, { type: 'nomination.made', nominator: 2, nominee: 7 }, { day: 2, phase: 'day' }),
    journalEntry(4, { type: 'vote.cast', nominee: 7, casts: [{ voter: 3, inFavor: true, deadVoteConsumed: true }, { voter: 4, inFavor: false, deadVoteConsumed: false }] }, { day: 2, phase: 'day' }),
    journalEntry(5, { type: 'vote.settled', nominator: 2, nominee: 7, votes: 4, threshold: 3, tied: false, invalidated: false, result: 'passed' }, { day: 2, phase: 'day' }),
    journalEntry(6, { type: 'execution.resolved', seat: 7, died: true }, { day: 2, phase: 'day' }),
    journalEntry(7, { type: 'game.ended', winner: 'good', reason: 'all-demons-dead' }, { day: 2, phase: 'day' }),
  ];
  return snapshot;
}

function openRoom() {
  const store = snapshotStore(finished());
  render(<GameRoom room={{ ...room, viewer: 'player' }} adapterFactory={() => store.adapter} onLeave={() => {}} onProfile={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: /查看结算|揭晓圆桌/ }));
  return store;
}

it('relates structured receipts, choices, effects and ballots to their actual participants', () => {
  const entries = [
    journalEntry(1, { type: 'information.received', recipientSeat: 1, channel: 'ability', actualMessage: { type: 'playerRole', player: { seat: 2 }, role: 'imp' } }, { actorSeat: 3 }),
    journalEntry(2, { type: 'choice.made', chooserSeat: 4, displayRole: 'monk', choiceKind: 'player', selection: { seats: [2] } }),
    journalEntry(3, { type: 'effect.changed', effectId: 'e1', targetSeat: 5, sourceSeat: 6, role: 'poisoner', kind: 'poisoned', state: 'active' }),
    journalEntry(4, { type: 'vote.cast', nominee: 7, casts: [{ voter: 1, inFavor: false, deadVoteConsumed: false }] }),
  ];
  expect(journalSeats(entries)).toEqual([1, 2, 3, 4, 5, 6, 7]);
});

it('does not infer seat references from numeric information or player-authored statements', () => {
  expect(journalSeats([
    journalEntry(1, { type: 'information.received', recipientSeat: 1, channel: 'ability', actualMessage: { type: 'evilNeighborPairs', count: 2 } }),
    journalEntry(2, { type: 'public.claim', seat: 3, claim: { type: 'statement', text: '我觉得7号是恶魔' } }),
  ])).toEqual([1, 3]);
});

it.each(['slayer', 'moonchild'] as const)('links both the actor and target of a %s declaration', type => {
  expect(journalSeats([journalEntry(1, { type: 'public.claim', seat: 2,
    claim: { type, target: 7, intentId: 'targeted-claim' },
  })])).toEqual([2, 7]);
});

it('opens a revealed player history from the real room table, keeping full action context', () => {
  openRoom();
  fireEvent.click(screen.getByRole('button', { name: /^1号，/ }));
  const panel = screen.getByRole('tabpanel', { name: '本局结算' });
  expect(within(panel).getByText('自以为是共情者')).toBeTruthy();
  expect(journalSummaryTexts(panel).some(text => text.includes('玩家1（酒鬼）以共情者身份得知'))).toBe(true);
  expect(within(panel).queryByText(/4票/)).toBeNull();
  expect(screen.getByRole('button', { name: /^1号，/ }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(within(panel).getByRole('button', { name: '查看全局回顾' }));
  expect(journalSummaryTexts(panel).some(text => text.includes('4票'))).toBe(true);
});

it('locates every seat in a combined nomination and ballot summary without a details control', () => {
  openRoom();
  const panel = screen.getByRole('tabpanel', { name: '本局结算' });
  fireEvent.click(within(panel).getByRole('button', { name: /在圆桌上查看.*4票/ }));
  for (const seat of [2, 3, 4, 7]) {
    expect(screen.getByRole('button', { name: new RegExp(`^${seat}号，`) }).classList.contains('game-seat--review-related')).toBe(true);
  }
  expect(within(panel).queryByText(/查看明细/)).toBeNull();
  expect(journalSummaryTexts(panel).some(text => text.includes('4票'))).toBe(true);
});

it('clears review selection for a new game and follows newly delivered reveal history', () => {
  const store = openRoom();
  fireEvent.click(screen.getByRole('button', { name: /^1号，/ }));
  const next = finished();
  next.gameId = 'next-review-game';
  next.journal = [];
  act(() => store.replace(next));
  fireEvent.click(screen.getByRole('button', { name: /查看结算|揭晓圆桌/ }));
  expect(screen.queryByRole('button', { name: '查看全局回顾' })).toBeNull();
  act(() => store.replace({ ...next, journal: finished().journal }));
  expect(journalSummaryTexts().some(text => text.includes('4票'))).toBe(true);
});
