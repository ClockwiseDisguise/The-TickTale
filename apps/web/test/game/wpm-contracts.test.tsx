// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { GameInformation } from '@ticktale/core';
import type { NightAction } from '../../src/features/game/model';
import { informationContent, informationReceipt } from '../../src/features/game/journal/journalRendering';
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

it.each([
  [{ type: 'abilityGrant', role: 'scarlet-woman', direction: 'received' }, '', '红唇女郎', '你获得了以下角色的能力：', '你获得了红唇女郎的能力。'],
  [{ type: 'abilityGrant', role: 'butler', direction: 'received' }, 'cannibal', '管家', '你获得了以下角色的能力：', '你获得了管家的能力。'],
  [{ type: 'abilityGrant', role: 'golem', direction: 'given' }, 'boffin', '魔像', '你授予了以下角色的能力：', '你授予了魔像的能力。'],
  [{ type: 'roleInPlay', role: 'widow' }, '', '寡妇', '你得知以下角色在场：', '寡妇在场。'],
  [{ type: 'roleInPlay', role: 'spy' }, 'alchemist', '间谍', '你的炼金配方是以下角色：', '你的配方是间谍，没有间谍的能力。'],
  [{ type: 'roleInPlay', role: 'widow' }, 'alchemist', '寡妇', '你的炼金配方是以下角色：', '你的配方是寡妇，没有寡妇的能力。'],
  [{ type: 'roleInPlay', role: 'mastermind' }, 'alchemist', '主谋', '你的炼金配方是以下角色：', '你的配方是主谋，没有主谋的能力。'],
  [{ type: 'roleInPlay', role: 'marionette' }, 'alchemist', '提线木偶', '你的炼金配方是以下角色：', '你的配方是提线木偶，没有提线木偶的能力。'],
] as const)('shows a single role token and preserves the private receipt in history for %j (%s)', (value, source, name, prompt, text) => {
  const entry = journalEntry(1, { type: 'information.received', recipientSeat: 1, channel: 'ability', actualMessage: value,
    ...(source ? { displayRole: source } : {}) }, { actionId: 'delivery' });
  if (entry.event.type !== 'information.received') throw new Error('missing receipt');
  const information = informationReceipt({ ...entry, event: entry.event }, 'seat1');
  expect(information.text).toBe(text);
  const current = { ...action(value), roleId: information.sourceRoleId, information };
  const { container } = render(<ActionCard action={current} snapshot={playerSnapshot()} host={false} begin={() => {}} send={vi.fn()} now={0} />);
  expect(container.querySelector('.action-shell__prompt')?.textContent).toBe(prompt);
  expect(container.querySelector('.information-card__label')?.textContent).toBe(name);
  expect(container.querySelector('.information-card__description')).toBeNull();
  expect(container.textContent).not.toContain('瘟疫医生');
  expect(summarizeJournal([entry], { selfSeat: 1 }).map(row => row.text).join('')).toContain(text);
});

it('shows only the delivered Legion group in the action and its journal', () => {
  const value = { ...message, audience: 'demon' as const, minions: [] };
  const information = informationContent(value, { ...receipt(), sourceRoleId: 'Legion', recognition: undefined });
  const current = { ...action(value), roleId: 'Legion', information };
  const { container } = render(<ActionCard action={current} snapshot={playerSnapshot({ seats: seats() })} host={false} begin={() => {}} send={vi.fn()} now={0} />);
  expect(container.textContent).toContain('同组');
  expect(container.textContent).toContain('玩家3');
  expect(container.textContent).not.toMatch(/没有爪牙|玩家2|魔术师/);
  const entry = journalEntry(1, { type: 'information.received', recipientSeat: 1, channel: 'ability', displayRole: 'legion', actualMessage: value });
  expect(summarizeJournal([entry], { selfSeat: 1 })[0]?.text).toContain('同组军团玩家是1号和3号');
});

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
