// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { GameInformation } from '@ticktale/core';
import type { NightAction } from '../../src/features/game/model';
import { informationContent } from '../../src/features/game/journal/journalRendering';
import { summarizeJournal } from '../../src/features/game/journal/journalSummary';
import { informationText } from '../../src/features/game/journal/summaryText';
import { journalSeats } from '../../src/features/game/journal/journalSeats';
import { InformationContent } from '../../src/features/game/night/NightInformation';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { grimoireTable } from '../../src/features/game/panels/GrimoirePanel';
import { SeatRing } from '../../src/features/game/seats/SeatRing';
import { visibleSeatRole } from '../../src/features/game/seats/visibleSeatRole';
import { hostSnapshot, playerSnapshot, targetAction } from '../fixtures/snapshots';
import { journalEntry } from '../fixtures/journal';

beforeEach(() => { vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const message = { type: 'teamRecognition', audience: 'minions', demons: [{ seat: 1 }, { seat: 3 }], minions: [{ seat: 2 }] } as const satisfies GameInformation;
function receipt(value: GameInformation = message) {
  return informationContent(value, { id: 'receipt', channel: 'setup', messageType: value.type, sourceRoleId: '', round: 1, playerIds: [], text: '' });
}
function seats() { return playerSnapshot().seats.map(seat => ({ ...seat, id: String(seat.number), revealedRole: 'Imp' })); }
function action(value: GameInformation): NightAction {
  return { ...targetAction(), roleId: '__recognition', actorId: '1', stage: 'complete', status: 'done', information: receipt(value), content: { type: 'information', message: value } };
}

it('maps every authorized demon candidate and never designates a single true Demon', () => {
  const info = receipt();
  expect(info.recognition).toMatchObject({ demonId: '', demonIds: ['1', '3'], audience: 'minions', minionIds: ['2'] });
  render(<InformationContent info={info} seats={seats()} />);
  const members = within(screen.getByRole('region', { name: '邪恶互认' })).getAllByRole('listitem');
  expect(members).toHaveLength(3); expect(members[0]?.textContent).toContain('玩家1'); expect(members[1]?.textContent).toContain('玩家3');
  expect(screen.queryByText('小恶魔')).toBeNull();
});

it('uses the minion audience even when the recipient is in the demon candidate list', () => {
  render(<ActionCard action={action(message)} snapshot={playerSnapshot({ seats: seats(), selfSeatId: '1' })} host={false} begin={() => {}} send={vi.fn()} now={0} />);
  expect(document.querySelector('.action-shell__prompt')?.textContent).toBe('你得知了恶魔与其他爪牙：');
  const members = within(screen.getByRole('region', { name: '邪恶互认' })).getAllByRole('listitem');
  expect(members).toHaveLength(3);
});

it('uses the demon audience without guessing from the first candidate or the recipient seat', () => {
  const value = { ...message, audience: 'demon' as const, demons: [{ seat: 3 }, { seat: 4 }] };
  render(<ActionCard action={action(value)} snapshot={playerSnapshot({ seats: seats(), selfSeatId: '1' })} host={false} begin={() => {}} send={vi.fn()} now={0} />);
  expect(document.querySelector('.action-shell__prompt')?.textContent).toBe('你得知了你的爪牙：');
  const members = within(screen.getByRole('region', { name: '邪恶互认' })).getAllByRole('listitem');
  expect(members).toHaveLength(1); expect(members[0]?.textContent).toContain('玩家2');
});

it('previews all demon candidates from the recognition form reference', () => {
  const current = { ...targetAction(), roleId: '__minions', decision: { ...targetAction().decision!, type: 'recognition' as const, kind: 'storyteller' as const,
    reference: { audience: 'minions', demons: [{ seat: 1 }, { seat: 3 }], minions: [{ seat: 2 }], recipientSeats: [2] } } };
  render(<ActionCard action={current} snapshot={hostSnapshot({ seats: seats() })} host begin={() => {}} send={vi.fn()} now={0} />);
  expect(within(screen.getByRole('region', { name: '邪恶互认' })).getAllByRole('listitem')).toHaveLength(3);
});

it('retains a masked grimoire seat while clearing previous role, perception and alignment without secret fallback', () => {
  const snapshot = hostSnapshot({ grimoire: { state: 'viewing', id: 'grant', actorSeat: 4, players: [{ seat: 7, role: null, alignment: null,
    perceivedRole: null, alive: true, drunk: false, poisoned: false, deadVoteAvailable: true }] } });
  snapshot.seats[6] = { ...snapshot.seats[6]!, revealedRole: 'Imp', perceivedReveal: 'Washerwoman', revealedFaction: 'evil' };
  const table = grimoireTable(snapshot);
  expect(table.seats).toHaveLength(7);
  expect(table.seats[6]).toMatchObject({ revealedRole: undefined, perceivedReveal: undefined, revealedFaction: undefined });
  expect(visibleSeatRole(table, table.seats[6]!)).toBeUndefined();
  render(<SeatRing snapshot={table} selection={null} onChoose={() => {}} onSeat={() => {}} onManage={() => {}} now={0} />);
  expect(screen.getByRole('button', { name: '7号，玩家7' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /7号，玩家7，小恶魔/ })).toBeNull();
  expect(screen.queryByLabelText('7号认知角色：洗衣妇')).toBeNull();
});

it('keeps ambiguous team recognition structured in journal summaries and seat references', () => {
  const entries = [journalEntry(1, { type: 'information.received', recipientSeat: 2, channel: 'setup', actualMessage: message })];
  const text = summarizeJournal(entries, { storyteller: true }).map(row => row.text).join('');
  expect(text).toContain('1号'); expect(text).toContain('3号'); expect(text).not.toMatch(/1号是恶魔|3号是恶魔/);
  expect(informationText(message, 2, { selfSeat: 2 })).toContain('1号');
  expect(journalSeats(entries)).toEqual([1, 2, 3]);
});

it('renders generic role-in-play information with its authorized role token and no hidden source', () => {
  const info = receipt({ type: 'roleInPlay', role: 'widow' });
  expect(info.roleId).toBe('Widow'); expect(info.sourceRoleId).toBe('');
  render(<InformationContent info={info} seats={seats()} />);
  expect(screen.getByText('寡妇')).toBeTruthy();
  expect(informationText({ type: 'roleInPlay', role: 'monk' })).toContain('僧侣');
});

it('keeps each audience candidate list when the Demon receipt precedes the Minion receipt', () => {
  const action = { actorSeat: 1, actionId: 'system-recognition' };
  const entries = [
    journalEntry(1, { type: 'action.started', role: 'test-system', abilityKey: 'recognition', mode: 'actual', system: true }, action),
    journalEntry(2, { type: 'information.received', recipientSeat: 1, channel: 'setup', actualMessage: { ...message, audience: 'demon', demons: [] } }, action),
    journalEntry(3, { type: 'information.received', recipientSeat: 2, channel: 'setup', actualMessage: message }, action),
  ];
  const text = summarizeJournal(entries, { storyteller: true }).map(row => row.text).join('');
  expect(text).toContain('1号'); expect(text).toContain('3号'); expect(text).not.toContain('test-system');
  expect(text).not.toMatch(/1号是恶魔|3号是恶魔/);
});
