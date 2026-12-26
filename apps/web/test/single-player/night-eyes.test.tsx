// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { mockResizeObserver } from '../fixtures/browser';
import { mockDialogMethods } from '../fixtures/dialog';
import { playerSnapshot, room } from '../fixtures/snapshots';
import { MyRolePanel } from '../../src/features/game/panels/MyRolePanel';
import { NightObservationContext } from '../../src/features/single-player/NightEyes';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('单条能力状态在卡片主体居中显示，不能留下空选择框', () => {
  mockResizeObserver();
  mockDialogMethods();
  const text = '你已失去能力，夜间请保持闭眼。';
  const snapshot = playerSnapshot({
    phase: 'night', round: 2, myRole: { roleId: 'Wraith', faction: 'evil' },
    nightInformation: [{ id: 'status', channel: 'ability', round: 2, phaseKey: 'N2',
      sourceRoleId: 'Wraith', messageType: 'abilityState', playerIds: [], text }],
  });
  render(<MyRolePanel room={{ ...room, viewer: 'player' }} snapshot={snapshot}
    send={() => true} begin={() => {}} now={0} />);
  const night = screen.getByRole('tabpanel', { name: '第2夜' });
  expect(night.querySelector('.action-shell__choice')?.textContent).toBe(text);
  expect(night.querySelector('.action-shell__prompt')).toBeNull();
});

it('幽魂的睁闭眼在本席能力说明下，不占行动时间线，也不覆盖实际收件', () => {
  mockResizeObserver();
  mockDialogMethods();
  const setOpen = vi.fn(async () => {});
  const view = { seat: 1, night: 1, open: true, complete: false, awake: [3], together: [3],
    seen: [{ seat: 2, targets: [4] }] };
  const snapshot = playerSnapshot({
    phase: 'night', round: 1, myRole: { roleId: 'Wraith', faction: 'evil' },
    nightInformation: [{ id: 'team', channel: 'setup', round: 1, phaseKey: 'N1',
      sourceRoleId: '', messageType: 'teamRecognition', playerIds: ['s3'], text: '你认识了其他邪恶玩家。' }],
  });
  snapshot.seats[2]!.name = '白鸦';
  const panel = (seat: number) => <NightObservationContext.Provider value={{ view, setOpen }}>
    <MyRolePanel room={{ ...room, viewer: 'player' }} snapshot={{ ...snapshot, selfSeatId: 's' + seat }}
      send={() => true} begin={() => {}} now={0} />
  </NightObservationContext.Provider>;
  const { container, rerender } = render(panel(1));
  const timeline = within(container.querySelector<HTMLElement>('.player-action-timeline')!);
  expect(timeline.getByText('1 / 1')).toBeTruthy();
  expect(timeline.queryByRole('button', { name: '闭眼' })).toBeNull();
  expect(screen.getByText('你与3号 白鸦一同醒来')).toBeTruthy();
  fireEvent.click(screen.getByText('本夜所见'));
  expect(screen.getByRole('list', { name: '本夜所见' }).textContent).toContain('2号 玩家2 指向 4号 玩家4');
  fireEvent.click(screen.getByRole('button', { name: '闭眼' }));
  expect(setOpen).toHaveBeenCalledWith(false);
  rerender(panel(2));
  expect(screen.queryByText('本夜所见')).toBeNull();
  expect(screen.queryByRole('button', { name: '闭眼' })).toBeNull();
});
