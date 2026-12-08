import {expect, it} from 'vitest';
import {journalEntry} from '../fixtures/journal';
import {informationReceipt, ownInformationEntries, JOURNAL_EVENT_NAMES, renderJournalEntry} from '../../src/features/game/journal/journalRendering';
import {compactEntry} from '../../src/features/game/journal/summaryText';
import {journalSeats} from '../../src/features/game/journal/journalSeats';

it('renders a completed secret ballot without inventing a tally or hand list', () => {
  const entry = journalEntry(1, {type: 'vote.completed', nominator: 1, nominee: 2, visibility: 'blind'}, {phase: 'day', audience: {kind: 'public'}});
  expect(JOURNAL_EVENT_NAMES[entry.event.type]).toBeTruthy();
  expect(renderJournalEntry(entry)).toContain('保密');
  expect(compactEntry(entry, {})).toContain('保密');
  expect(compactEntry(entry, {})).not.toMatch(/得\d+票|门槛|最高票/);
  expect(journalSeats([entry])).toEqual([1, 2]);
});
it('renders the supplied raw hands without requiring hidden debit details', () => {
  const entry = journalEntry(1, {type: 'vote.handsShown', nominee: 2, casts: [{voter: 3, inFavor: true, votes: 2}]}, {phase: 'day', audience: {kind: 'public'}});
  expect(JOURNAL_EVENT_NAMES[entry.event.type]).toBeTruthy();
  expect(renderJournalEntry(entry)).toContain('3号');
  expect(compactEntry(entry, {})).toContain('3号');
  expect(compactEntry(entry, {})).not.toContain('消耗亡者票');
  expect(journalSeats([entry])).toEqual([2, 3]);
});

it.each([['given', '授予'], ['received', '获得']] as const)('renders a %s ability receipt without asserting a role is in play', (direction, verb) => {
  const entry = journalEntry(1, {type: 'information.received', recipientSeat: 2, channel: 'setup', actualMessage: {type: 'abilityGrant', role: 'golem', direction}});
  const receipt = informationReceipt(ownInformationEntries([entry], 2)[0]!, 'epoch');
  expect(receipt).toMatchObject({messageType: 'abilityGrant', grantDirection: direction, playerIds: []});
  expect(receipt.text).toContain(verb);
  expect(compactEntry(entry, {})).toContain(verb);
  expect(receipt.text).not.toContain('在场');
  expect(journalSeats([entry])).toEqual([2]);
});
