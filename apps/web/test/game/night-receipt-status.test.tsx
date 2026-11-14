// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { GameInformation, JournalEntry } from '@ticktale/core';
import { MyRolePanel } from '../../src/features/game/panels/MyRolePanel';
import { informationReceipt, ownInformationEntries } from '../../src/features/game/journal/journalRendering';
import { journalEntry } from '../fixtures/journal';
import { playerSnapshot, room } from '../fixtures/snapshots';

afterEach(cleanup);

function show(roleId: string, entries: JournalEntry[], round = 1) {
  const information = ownInformationEntries(entries, 1).map(entry => informationReceipt(entry, 'receipt-status'));
  render(<MyRolePanel room={{ ...room, viewer: 'player' }} snapshot={playerSnapshot({
    round, myRole: { roleId, faction: 'good' }, journal: entries, nightInformation: information,
  })} send={() => true} begin={() => {}} now={0} />);
  return screen.getByRole('heading', { name: '技能操作' }).parentElement!;
}

it.each([
  ['washerwoman', 'Washerwoman', '首夜信息将在流程到达时送达'],
  ['librarian', 'Librarian', '首夜信息将在流程到达时送达'],
  ['investigator', 'Investigator', '首夜信息将在流程到达时送达'],
  ['chef', 'Chef', '首夜信息将在流程到达时送达'],
  ['empath', 'Empath', '共情者信息流程进行中'],
  ['fortuneteller', 'Fortuneteller', '占卜师选人流程进行中'],
  ['undertaker', 'Undertaker', '首夜没有处决记录，无需行动'],
  ['ravenkeeper', 'Ravenkeeper', '通常无需操作'],
])('%s keeps setup identity in history without marking the night ability delivered', (role, roleId, waiting) => {
  const entry = journalEntry(1, { type: 'information.received', recipientSeat: 1, displayRole: role,
    channel: 'setup', actualMessage: { type: 'identity', role, alignment: 'good' },
  }, { phase: 'day' });
  const operation = show(roleId!, [entry]);
  expect(operation.textContent).not.toContain('本夜信息已送达');
  expect(operation.textContent).toContain(waiting);
  expect(within(screen.getByRole('region', { name: '收到的信息' })).getByText(/你的角色是/)).toBeTruthy();
  expect(document.querySelector('.game-timeline')?.textContent).toContain('你的角色是');
});

it.each<GameInformation>([
  { type: 'evilRecognition', demon: { seat: 1 }, minions: [{ seat: 2 }] },
  { type: 'demonBluffs', bluffs: ['chef', 'empath', 'monk'] },
])('does not treat setup $type as an ability receipt', actualMessage => {
  const operation = show('Imp', [journalEntry(1, { type: 'information.received', recipientSeat: 1,
    displayRole: 'imp', channel: 'setup', actualMessage,
  })]);
  expect(operation.textContent).not.toContain('本夜信息已送达');
  expect(operation.textContent).toContain('无需选择击杀目标');
});

it.each([
  { role: 'chef', day: 0, round: 1, delivered: true },
  { role: 'chef', day: 0, round: 2, delivered: false },
  { role: 'empath', day: 0, round: 1, delivered: false },
])('matches actual ability delivery to role and night: $role/$day/$round', ({ role, day, round, delivered }) => {
  const entry = journalEntry(1, { type: 'information.received', recipientSeat: 1,
    displayRole: role, channel: 'ability', actualMessage: { type: 'evilNeighborPairs', count: 0 },
  }, { day });
  const operation = show('Chef', [entry], round);
  expect(operation.textContent?.includes('本夜信息已送达')).toBe(delivered);
});
