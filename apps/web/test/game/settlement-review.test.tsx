// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { GameRoom } from '../../src/features/game/GameRoom';
import { summarizeJournal } from '../../src/features/game/journal/journalSummary';
import * as journalImage from '../../src/features/game/journal/journalImage';
import { layoutJournal } from '../../src/features/game/journal/journalImageLayout';
import { journalSeats } from '../../src/features/game/journal/journalSeats';
import { journalEntry, journalSummaryTexts } from '../fixtures/journal';
import { playerSnapshot, room, snapshotStore } from '../fixtures/snapshots';

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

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

it('exports the whole game from a seat review only after all earlier pages arrive', async () => {
  const generate = vi.spyOn(journalImage, 'createJournalImages').mockResolvedValue([new Blob()]);
  const revokeObjectURL = vi.fn();
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:review', revokeObjectURL });
  const store = openRoom();
  const full = finished();
  const partial = { ...full, journal: full.journal.slice(-2), journalStatus: { loading: false, hasEarlier: true } };
  act(() => store.replace(partial));
  fireEvent.click(screen.getByRole('button', { name: /^1号，/ }));
  fireEvent.click(screen.getByRole('button', { name: '导出日志长图' }));
  expect(store.commands.at(-1)).toMatchObject({ type: 'loadHistory', key: 'all' });
  expect(screen.getByText('正在同步全部昼夜的日志…')).toBeTruthy();
  act(() => store.replace({ ...partial, journalStatus: { loading: true, error: '网络异常' } }));
  expect(screen.queryByRole('link', { name: /下载/ })).toBeNull();
  expect(generate).not.toHaveBeenCalled();
  act(() => store.replace(full));
  const link = await screen.findByRole('link', { name: '下载 PNG' });
  expect(link.getAttribute('href')).toBe('blob:review');
  expect(generate.mock.calls[0]?.[0].journal).toEqual(full.journal);
  fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:review');
});

it('uses the role at each event without printing private seat labels on a shared image', () => {
  const snapshot = finished();
  snapshot.seats[0]!.name = '私人备注';
  snapshot.seats[0]!.revealedRole = 'Monk';
  snapshot.journal.push(journalEntry(8, { type: 'identity.changed', seat: 1, before: 'drunk', after: 'monk' }, { day: 2, phase: 'day' }));
  const groups = journalImage.exportGroups(snapshot);
  expect(groups.map(group => group.title)).toEqual(['第 1 夜', '第 2 天']);
  const text = groups.flatMap(group => group.rows.map(row => row.text)).join('');
  expect(text).toContain('1号（酒鬼）以共情者身份得知');
  expect(text).toContain('得4票');
  expect(text).not.toMatch(/私人备注|玩家\d/);
});

it('colors the player label by the revealed alignment at each event in the review and PNG', () => {
  const store = openRoom();
  const snapshot = finished();
  snapshot.seats[1]!.revealedFaction = 'evil';
  snapshot.journal = [
    journalEntry(1, { type: 'life.changed', seat: 2, alive: false }),
    journalEntry(2, { type: 'alignment.changed', seat: 2, before: 'good', after: 'evil' }),
    ...snapshot.journal.slice(2),
  ];
  act(() => store.replace(snapshot));
  const panel = screen.getByRole('tabpanel', { name: '本局结算' });
  expect(within(panel).getByText('2号 玩家2', { selector: '.journal-summary .game-text--evil' })).toBeTruthy();
  expect(within(panel).getAllByText('7号 玩家7', { selector: '.journal-summary .game-text--evil' }).length).toBeGreaterThan(0);

  const pages = layoutJournal(journalImage.exportGroups(snapshot), value => value.length * 34);
  const sections = pages[0]!.sections;
  expect(sections[0]!.lines[0]!.parts[0]).toMatchObject({ text: '2号（共情者）', tone: 'good' });
  const ballot = sections[1]!.lines.flatMap(line => line.parts);
  expect(ballot).toContainEqual({ text: '2号', tone: 'evil' });
  expect(ballot).toContainEqual({ text: '7号（小恶魔）', tone: 'evil' });
});

it('keeps every line of an unusually long phase in order across bounded PNG pages', () => {
  const groups = journalImage.exportGroups(finished());
  const group = groups[0]!;
  const row = group.rows[0]!;
  const text = '1号（酒鬼）选择了2号（共情者）。'.repeat(500);
  const pages = layoutJournal([{ ...group, rows: [{ ...row, text }] }], value => value.length * 34);
  expect(pages.length).toBeGreaterThan(1);
  expect(pages.every(page => page.height < 14000)).toBe(true);
  const lines = pages.flatMap(page => page.sections.flatMap(section => section.lines));
  expect(lines.flatMap(line => line.parts.map(part => part.text)).join('')).toBe(text);
  expect(lines.some(line => line.parts.at(-1)?.text.endsWith('号'))).toBe(false);
  expect(lines.filter(line => line.first)).toHaveLength(1);
});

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
  expect(journalSummaryTexts(panel).some(text => text.includes('1号 玩家1（酒鬼）以共情者身份得知'))).toBe(true);
  expect(within(panel).queryByText(/4票/)).toBeNull();
  expect(screen.getByRole('button', { name: /^1号，/ }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(within(panel).getByRole('button', { name: '查看全局回顾' }));
  expect(journalSummaryTexts(panel).some(text => text.includes('4票'))).toBe(true);
});

it('shows a concise ballot row without a locate action or a second list of voters', () => {
  openRoom();
  const panel = screen.getByRole('tabpanel', { name: '本局结算' });
  expect(within(panel).queryByRole('button', { name: /在圆桌上查看/ })).toBeNull();
  const ballot = journalSummaryTexts(panel).filter(text => text.includes('4票'));
  expect(ballot).toHaveLength(1);
  expect(ballot[0]).toBe('2号 玩家2（共情者）提名7号 玩家7（小恶魔），得4票（门槛3票）。7号 玩家7（小恶魔）暂列处决候选。');
});

it('folds notifications into the same death but keeps protection, revival and subsequent death', () => {
  const entries = [
    journalEntry(1, {type:'death.resolved', seat:1, outcome:'killed', tags:[], sourceSeat:9}, {actionId:'wave'}),
    journalEntry(2, {type:'life.announced', seat:1, alive:false}),
    journalEntry(3, {type:'rule.applied', role:'poppygrower', abilityKey:'recognition', rule:'system-information-requested'}),
    journalEntry(4, {type:'death.resolved', seat:2, outcome:'killed', tags:[], sourceSeat:9}, {actionId:'wave'}),
    journalEntry(5, {type:'life.announced', seat:2, alive:false}),
    journalEntry(6, {type:'death.resolved', seat:3, outcome:'prevented', tags:[], sourceSeat:9}),
    journalEntry(7, {type:'life.changed', seat:1, alive:true}),
    journalEntry(8, {type:'death.resolved', seat:1, outcome:'killed', tags:[], sourceSeat:9}, {actionId:'next'}),
    journalEntry(9, {type:'life.announced', seat:1, alive:false}),
  ];
  const rows = summarizeJournal(entries, {storyteller:true, settlement:true});
  expect(rows).toHaveLength(4);
  expect(rows[0]!.text).toMatch(/1号.*2号.*死亡/);
  expect(rows[1]!.text).toContain('保护');
  expect(rows[2]!.text).toContain('复活');
  expect(rows[3]!.text).toContain('1号');
  expect(entries).toHaveLength(9);
});

it('preserves the nomination before a triggered death and shows the tally after it', () => {
  const phase = { day: 1, phase: 'day' as const };
  const entries = [
    journalEntry(1, { type: 'nomination.made', nominator: 1, nominee: 9 }, phase),
    journalEntry(2, { type: 'death.resolved', seat: 1, outcome: 'killed', tags: [], sourceSeat: 10 }, phase),
    journalEntry(3, { type: 'vote.cast', nominee: 9, casts: [] }, phase),
    journalEntry(4, { type: 'vote.settled', nominator: 1, nominee: 9, votes: 6, threshold: 5, tied: false, invalidated: false, result: 'passed' }, phase),
  ];
  const rows = summarizeJournal(entries, { storyteller: true, settlement: true });
  expect(rows.map(row => row.text)).toEqual(['1号提名了9号。', expect.stringContaining('死亡'), expect.stringContaining('9号得6票')]);
  expect(rows[2]!.text).not.toContain('1号提名');
});

it('places an execution at the original death before the effects it triggered', () => {
  const phase = { day: 1, phase: 'day' as const };
  const entries = [
    journalEntry(1, { type: 'life.changed', seat: 9, alive: false }, phase),
    journalEntry(2, { type: 'death.resolved', seat: 2, outcome: 'killed', tags: [], sourceSeat: 9 }, phase),
    journalEntry(3, { type: 'death.resolved', seat: 9, outcome: 'killed', tags: ['execution'], sourceSeat: null }, phase),
    journalEntry(4, { type: 'execution.resolved', seat: 9, died: true }, phase),
  ];
  const rows = summarizeJournal(entries, { storyteller: true, settlement: true });
  expect(rows.map(row => row.text)).toEqual([expect.stringMatching(/9号.*处决/), expect.stringContaining('2号')]);
  expect(entries[0]!.event.type).toBe('life.changed');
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
