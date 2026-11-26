// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MyRolePanel } from '../../src/features/game/panels/MyRolePanel';
import { playerSnapshot, room, targetAction } from '../fixtures/snapshots';
import { journalEntry } from '../fixtures/journal';

afterEach(cleanup);

it('keeps delivered identities and earlier ability logs visible after becoming the demon', () => {
  const journal = [
    journalEntry(1, { type: 'information.received', recipientSeat: 1, channel: 'setup', displayRole: 'scarlet-woman', actualMessage: { type: 'identity', role: 'scarlet-woman', alignment: 'evil' } }),
    journalEntry(2, { type: 'information.received', recipientSeat: 1, channel: 'setup', displayRole: 'scarlet-woman', actualMessage: { type: 'evilRecognition', demon: { seat: 5 }, minions: [{ seat: 1 }] } }),
    journalEntry(3, { type: 'information.received', recipientSeat: 1, channel: 'setup', displayRole: 'scarlet-woman', actualMessage: { type: 'identity', role: 'imp', alignment: 'evil' } }, { phase: 'day', day: 1 }),
    journalEntry(4, { type: 'information.received', recipientSeat: 2, channel: 'setup', actualMessage: { type: 'identity', role: 'poisoner', alignment: 'evil' } }),
    journalEntry(5, { type: 'information.received', recipientSeat: 1, channel: 'ability', displayRole: 'imp', actualMessage: { type: 'identity', role: 'chef', alignment: 'good' } }),
  ];
  const snapshot = playerSnapshot({ journal, myRole: { roleId: 'Imp', faction: 'evil' }, myAction: undefined,
    actionHistory: [{ ...targetAction('Monk'), round: 1, stage: 'complete', status: 'done', targets: ['s2'] }] });
  render(<MyRolePanel room={room} snapshot={snapshot} send={() => true} begin={() => {}} now={0} />);
  expect(screen.getByRole('heading', { name: '小恶魔', level: 2 })).toBeTruthy();
  const night = screen.getByRole('heading', { name: '第 1 夜' }).closest('details')!;
  const day = screen.getByRole('heading', { name: '第 1 天' }).closest('details')!;
  expect(night.textContent).toContain('初始身份：红唇女郎 · 邪恶阵营');
  expect(day.textContent).toContain('红唇女郎 → 小恶魔 · 邪恶阵营');
  expect(within(night).getByRole('region', { name: '已提交选择' }).textContent).toContain('玩家2');
  expect(night.textContent).not.toMatch(/投毒者|初始身份：厨师/);
  const log = document.querySelector('.journal-view')!;
  expect(log.textContent).toContain('红唇女郎');
  expect(log.textContent).toContain('小恶魔');
  expect(log.textContent).toContain('5号');
  expect(journal[0]!.event).toMatchObject({ actualMessage: { role: 'scarlet-woman' } });
});
