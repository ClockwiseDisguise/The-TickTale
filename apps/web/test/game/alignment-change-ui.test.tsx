// @vitest-environment jsdom
import { mockDialogMethods } from '../fixtures/dialog';
import { mockResizeObserver } from '../fixtures/browser';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { NightInformationNotice } from '../../src/features/game/night/NightInformation';
import { MyRolePanel } from '../../src/features/game/panels/MyRolePanel';
import { hostSnapshot, playerSnapshot, room as fixtureRoom, targetAction } from '../fixtures/snapshots';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import type { NightAction } from '../../src/features/game/model';

const room = { ...fixtureRoom, viewer: 'player' as const, profile: { ...fixtureRoom.profile, id: 'p1' } };

beforeEach(() => {
  sessionStorage.clear();
  mockResizeObserver();
  mockDialogMethods();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each([
  { messageType: 'alignment' as const, alignment: 'good' as const, expected: '已告知3号 玩家3阵营变更为善良阵营。' },
  { messageType: 'preacherChosen' as const, expected: '已告知3号 玩家3被传教士选中并失去了能力。' },
])('keeps the actual recipient in the storyteller $messageType receipt', ({ messageType, alignment, expected }) => {
  const action: NightAction = { ...targetAction('Preacher'), stage: 'complete', status: 'done', cardStage: 'delivered', cardRecipientId: 's3',
    information: { id: 'notice', channel: 'ability', sourceRoleId: 'Preacher', messageType, alignment, round: 2, playerIds: [], text: '' } };
  const { container } = render(<ActionCard action={action} snapshot={hostSnapshot()} host begin={() => {}} send={() => true} now={0} />);
  expect(container.querySelector('.action-shell__prompt')?.textContent).toBe(expected);
  expect(screen.getByRole('status').textContent).toBe('已发送');
});

it('shows alignment change modal with official good/evil icon and updated title', () => {
  const { rerender } = render(
    <NightInformationNotice
      information={[{
        id: 'epoch:align-evil', channel: 'ability', actionId: 'a1', messageType: 'alignment',
        sourceRoleId: '', sourceLabel: '收到的信息', round: 2, phaseKey: 'N2', playerIds: [],
        alignment: 'evil', text: '你的阵营现在是邪恶。',
      }]}
      storageKey="test-align-evil"
      blocked={false}
      onView={() => {}}
    />,
  );
  const evilDialog = screen.getByRole('dialog', { name: '你的阵营变更为：' });
  expect(within(evilDialog).getByText('邪恶阵营')).toBeTruthy();
  expect(evilDialog.querySelector('img[src="/grimoire/evil.png"]')).toBeTruthy();

  rerender(
    <NightInformationNotice
      information={[{
        id: 'epoch:align-good', channel: 'ability', actionId: 'a2', messageType: 'alignment',
        sourceRoleId: '', sourceLabel: '收到的信息', round: 2, phaseKey: 'N2', playerIds: [],
        alignment: 'good', text: '你的阵营现在是善良。',
      }]}
      storageKey="test-align-good"
      blocked={false}
      onView={() => {}}
    />,
  );
  const goodDialog = screen.getByRole('dialog', { name: '你的阵营变更为：' });
  expect(within(goodDialog).getByText('善良阵营')).toBeTruthy();
  expect(goodDialog.querySelector('img[src="/grimoire/good.png"]')).toBeTruthy();
});

it('renders alignment change as an ability card in MyRolePanel with official alignment icon', () => {
  const snapshot = playerSnapshot({
    phase: 'night',
    round: 2,
    myRole: { roleId: 'Washerwoman', faction: 'evil' },
    nightInformation: [{
      id: 'epoch:align-card', channel: 'ability', actionId: 'a3', messageType: 'alignment',
      sourceRoleId: '', sourceLabel: '收到的信息', round: 2, phaseKey: 'N2', playerIds: [],
      alignment: 'evil', text: '你的阵营现在是邪恶。',
    }],
  });
  const { container } = render(
    <MyRolePanel room={room} snapshot={snapshot} send={() => true} begin={() => {}} now={0} />,
  );
  const timeline = container.querySelector('.player-action-timeline') as HTMLElement;
  expect(within(timeline).getByRole('heading', { name: '阵营变更' })).toBeTruthy();
  expect(within(timeline).getByText('你的阵营变更为：')).toBeTruthy();
  expect(within(timeline).getByText('邪恶阵营')).toBeTruthy();
  expect(timeline.querySelectorAll('img[src="/grimoire/evil.png"]').length).toBeGreaterThanOrEqual(2);
});

it('decouples alignment badge from character category badge in MyRolePanel header', () => {
  const snapshot = playerSnapshot({
    phase: 'day',
    round: 1,
    myRole: { roleId: 'Washerwoman', faction: 'evil', remaining: 1 },
  });
  const { container } = render(
    <MyRolePanel room={room} snapshot={snapshot} send={() => true} begin={() => {}} now={0} />,
  );
  const factionBadge = container.querySelector('.faction-label.faction-label--evil');
  const categoryBadge = container.querySelector('.role-category-label.role-category-label--townsfolk');
  const remainingBadge = container.querySelector('.remaining-uses-inline');
  expect(factionBadge?.textContent).toBe('邪恶阵营');
  expect(categoryBadge?.textContent).toBe('镇民');
  expect(remainingBadge?.textContent).toBe('剩余 1 次');
});

it('shows ability state change modal with dedicated title and message text', () => {
  const { rerender } = render(
    <NightInformationNotice
      information={[{
        id: 'epoch:ability-off', channel: 'ability', actionId: 'a4', messageType: 'abilityState',
        sourceRoleId: '', sourceLabel: '收到的信息', round: 2, phaseKey: 'N2', playerIds: [],
        text: '你的能力现已失效。',
      }]}
      storageKey="test-ability-state"
      blocked={false}
      onView={() => {}}
    />,
  );
  const stateDialog = screen.getByRole('dialog', { name: '能力状态变更' });
  expect(within(stateDialog).getByText('你的能力现已失效。')).toBeTruthy();

  rerender(
    <NightInformationNotice
      information={[{
        id: 'epoch:preacher-off', channel: 'ability', actionId: 'a5', messageType: 'preacherChosen',
        sourceRoleId: '', sourceLabel: '收到的信息', round: 2, phaseKey: 'N2', playerIds: [],
        text: '你被传教士选中，失去了能力。',
      }]}
      storageKey="test-preacher"
      blocked={false}
      onView={() => {}}
    />,
  );
  const preacherDialog = screen.getByRole('dialog', { name: '能力状态变更' });
  expect(within(preacherDialog).getByText('你被传教士选中，失去了能力。')).toBeTruthy();
});
