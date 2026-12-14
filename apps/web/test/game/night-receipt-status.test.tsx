// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { GameInformation, JournalEntry } from '@ticktale/core';
import { MyRolePanel } from '../../src/features/game/panels/MyRolePanel';
import { informationReceipt, ownInformationEntries } from '../../src/features/game/journal/journalRendering';
import { journalEntry } from '../fixtures/journal';
import { playerSnapshot, room, targetAction } from '../fixtures/snapshots';

afterEach(cleanup);

it.each(['night', 'day'] as const)('separates the Fortune Teller submitted choice from received information during %s', phase => {
  render(<MyRolePanel room={{ ...room, viewer: 'player' }} snapshot={playerSnapshot({
    phase, round: 2, myRole: { roleId: 'Fortuneteller', faction: 'good' },
    actionHistory: [{ ...targetAction(), stage: 'complete', status: 'done', round: 1, targets: ['s2', 's3'] }],
    nightInformation: [{ id: 'fortune-result', channel: 'ability', messageType: 'demonAmongTwo', sourceRoleId: 'Fortuneteller', round: 1, playerIds: ['s2', 's3'], value: false, text: '2号与3号中没有恶魔。' }],
  })} send={() => true} begin={() => {}} now={0} />);
  fireEvent.click(screen.getByRole('tab', { name: '第1夜' }));
  expect(screen.getAllByRole('tabpanel', { hidden: true }).find(panel => !panel.hidden)?.textContent).toContain('已提交');
  fireEvent.click(screen.getByRole('button', { name: '下一张' }));
  const receipt = screen.getByRole('region', { name: '占卜师信息' });
  expect(screen.queryByText('2号与3号中没有恶魔。')).toBeNull();
  expect(within(receipt).getByText('无')).toBeTruthy();
  expect(within(receipt).getByText('玩家2')).toBeTruthy();
  expect(within(receipt).getByText('玩家3')).toBeTruthy();
});

function show(roleId: string, entries: JournalEntry[], round = 1) {
  const information = ownInformationEntries(entries, 1).map(entry => informationReceipt(entry, 'receipt-status'));
  render(<MyRolePanel room={{ ...room, viewer: 'player' }} snapshot={playerSnapshot({
    round, myRole: { roleId, faction: 'good' }, journal: entries, nightInformation: information,
  })} send={() => true} begin={() => {}} now={0} />);
  return screen.getAllByRole('tabpanel', { hidden: true }).find(panel => !panel.hidden)!;
}

it.each([
  ['washerwoman', 'Washerwoman', '今晚无需行动。'],
  ['librarian', 'Librarian', '今晚无需行动。'],
  ['investigator', 'Investigator', '今晚无需行动。'],
  ['chef', 'Chef', '今晚无需行动。'],
  ['empath', 'Empath', '今晚无需行动。'],
  ['fortuneteller', 'Fortuneteller', '轮到你时会提醒你。'],
  ['undertaker', 'Undertaker', '今晚无需行动。'],
  ['ravenkeeper', 'Ravenkeeper', '今晚无需行动。'],
  ['monk', 'Monk', '今晚无需行动。'],
])('%s keeps setup identity in history without marking the night ability delivered', (role, roleId, waiting) => {
  const entry = journalEntry(1, { type: 'information.received', recipientSeat: 1, displayRole: role,
    channel: 'setup', actualMessage: { type: 'identity', role, alignment: 'good' },
  }, { phase: 'day' });
  const operation = show(roleId!, [entry]);
  expect(operation.textContent).not.toContain('本夜信息已送达');
  expect(within(operation).getByRole('status').textContent).toBe(waiting);
  expect(operation.textContent).not.toMatch(/等待夜晚推进|当前无需操作|等待说书人发送信息/);
  expect(screen.queryByRole('region', { name: '收到的信息' })).toBeNull();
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
  expect(operation.textContent).toContain('已收到');
});

it.each([
  { role: 'chef', day: 0, round: 1, delivered: true },
  { role: 'chef', day: 0, round: 2, delivered: false },
])('matches actual ability delivery to role and night: $role/$day/$round', ({ role, day, round, delivered }) => {
  const entry = journalEntry(1, { type: 'information.received', recipientSeat: 1,
    displayRole: role, channel: 'ability', actualMessage: { type: 'evilNeighborPairs', count: 0 },
  }, { day });
  const operation = show('Chef', [entry], round);
  expect(operation.textContent?.includes('已收到')).toBe(delivered);
});
