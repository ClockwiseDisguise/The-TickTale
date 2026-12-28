// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { mockResizeObserver } from '../fixtures/browser';
import { MyRolePanel } from '../../src/features/game/panels/MyRolePanel';
import { DecisionsPanel } from '../../src/features/game/panels/DecisionsPanel';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { roleById } from '../../src/shared/roles/catalog';
import { informationContent } from '../../src/features/game/journal/journalRendering';
import type { NightAction } from '../../src/features/game/model';
import { hostSnapshot, pairAction, playerSnapshot, room as fixtureRoom } from '../fixtures/snapshots';

const playerRoom = { ...fixtureRoom, viewer: 'player' as const, profile: { ...fixtureRoom.profile, id: 'p1' } };
const stRoom = { ...fixtureRoom, viewer: 'storyteller' as const };

beforeEach(() => {
  sessionStorage.clear();
  mockResizeObserver();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('shows all current extra abilities without replacing the original identity', () => {
  const snapshot = playerSnapshot({ phase: 'day', round: 2,
    myRole: { roleId: 'Hermit', faction: 'good', abilityRoleIds: ['Recluse', 'Saint'] } });
  const { rerender } = render(<MyRolePanel room={playerRoom} snapshot={snapshot} send={() => true} begin={() => {}} now={0} />);
  expect(screen.getByRole('heading', { name: '隐士', level: 2 })).toBeTruthy();
  const strip = screen.getByLabelText('当前拥有的额外能力');
  expect(within(strip).getByText('陌客')).toBeTruthy();
  expect(within(strip).getByText('圣徒')).toBeTruthy();
  rerender(<MyRolePanel room={playerRoom} snapshot={{ ...snapshot, myRole: { ...snapshot.myRole!, abilityRoleIds: [] } }} send={() => true} begin={() => {}} now={0} />);
  expect(screen.queryByLabelText('当前拥有的额外能力')).toBeNull();
  expect(screen.getByRole('heading', { name: '隐士', level: 2 })).toBeTruthy();
});

it('keeps original role on player action card and prefixes gained ability lead-in copy', () => {
  const base = playerSnapshot({ phase: 'night', round: 2 });
  const snapshot = {
    ...base,
    myRole: { roleId: 'Philosopher', faction: 'good' as const, abilityRoleId: 'Empath' },
    nightInformation: [{
      id: 'epoch:phil-empath', channel: 'ability' as const, actionId: 'a-phil',
      messageType: 'evilNeighborCount' as const, sourceRoleId: 'Empath', round: 2, phaseKey: 'N2' as const,
      playerIds: [], value: 1, text: '相邻存活玩家中有 1 名邪恶玩家。',
    }],
  };
  const { container } = render(
    <MyRolePanel room={playerRoom} snapshot={snapshot} send={() => true} begin={() => {}} now={0} />,
  );
  const timeline = container.querySelector('.player-action-timeline') as HTMLElement;
  expect(within(timeline).getByRole('heading', { name: '哲学家' })).toBeTruthy();
  expect(timeline.querySelector('.action-shell__ability-lead')?.textContent).toBe('你正在使用共情者的能力，');
  const trigger = within(timeline).getByRole('button', { name: '技能说明' });
  fireEvent.pointerEnter(trigger, { pointerType: 'mouse' });
  const panel = within(timeline).getByRole('region', { name: '共情者技能说明' });
  expect(panel.textContent).toContain(roleById('Empath')!.text);
  fireEvent.click(trigger);
  fireEvent.pointerLeave(trigger, { pointerType: 'mouse' });
  expect(panel.isConnected).toBe(true);
  fireEvent.keyDown(trigger, { key: 'Escape' });
  expect(panel.isConnected).toBe(false);
  fireEvent.click(trigger);
  fireEvent.pointerDown(document.body);
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
});

it.each([
  ['Philosopher', '哲学家'],
  ['Amnesiac', '失忆者'],
])('keeps %s on the storyteller queue tab and action card when using another ability', (role, name) => {
  const base = hostSnapshot({ phase: 'night', round: 2 });
  const targetSeat = base.seats[1]!;
  const secretSeats = base.secretSeats.map(seat =>
    seat.id === targetSeat.id ? { ...seat, trueRole: role } : seat,
  );
  const snapshot = {
    ...base,
    secretSeats,
    queue: [{
      id: 'q-empath', actionId: 'a-empath-2', actorId: targetSeat.id, roleId: 'Empath',
      mode: 'M3' as const, stage: 'complete' as const, status: 'done' as const, cardStage: 'delivered' as const,
      targets: [], roleTargets: [], targetCount: 0, roleCount: 0, eligiblePlayers: [], eligibleRoles: [],
      information: {
        id: 'i-empath', channel: 'ability' as const, messageType: 'evilNeighborCount' as const,
        sourceRoleId: 'Empath', round: 2, playerIds: [], value: 1, text: '相邻存活玩家中有 1 名邪恶玩家。',
      },
    }],
  };
  const { container } = render(
    <DecisionsPanel room={stRoom} snapshot={snapshot} send={() => true} begin={() => {}} now={0} confirm={() => {}} />,
  );
  const tab = screen.getByRole('tab', { name: `${name}·共情者` });
  expect(tab.querySelector('img')?.getAttribute('src')).toBe(`/char-avatar/${role}.webp`);
  fireEvent.click(tab);
  expect(screen.getByRole('heading', { name })).toBeTruthy();
  expect(container.querySelector('.action-shell__ability-lead')?.textContent).toContain('正在使用共情者的能力，');
  fireEvent.click(screen.getByRole('button', { name: '技能说明' }));
  expect(screen.getByRole('region', { name: '共情者技能说明' }).textContent).toContain(roleById('Empath')!.text);
});

it('失忆者使用图书管理员能力时，告知对象仍是失忆者本人', () => {
  const action = { ...pairAction(), ownerRoleId: 'Amnesiac', roleId: 'Librarian' };
  const { container } = render(<ActionCard action={action} host snapshot={hostSnapshot()} send={() => true} begin={() => {}} now={0} />);
  expect(screen.getByRole('heading', { name: '失忆者' })).toBeTruthy();
  expect(container.querySelector('.action-shell__prompt')?.textContent).toContain('1号 玩家1正在使用图书管理员的能力，请告知他');
});

it('displays storyteller label for Plague Doctor seat-0 actions on queue tab and card', () => {
  const base = hostSnapshot({ phase: 'night', round: 2 });
  const snapshot = {
    ...base,
    queue: [{
      id: 'q-pd-poisoner', actionId: 'a-pd-1', actorId: '0', roleId: 'Poisoner',
      mode: 'M3' as const, stage: 'complete' as const, status: 'done' as const, cardStage: 'settled' as const,
      targets: [base.seats[0]!.id], roleTargets: [], targetCount: 0, roleCount: 0, eligiblePlayers: [], eligibleRoles: [],
    }],
  };
  const { container } = render(
    <DecisionsPanel room={stRoom} snapshot={snapshot} send={() => true} begin={() => {}} now={0} confirm={() => {}} />,
  );
  const tab = screen.getByRole('tab', { name: '投毒者' });
  expect(tab.getAttribute('title')).toBe('投毒者 · 说书人');
  fireEvent.click(tab);
  expect(container.querySelector('.action-shell__source')?.textContent).toBe('说书人');
});

it('shows the Alchemist icon and describes its Witch gift as an acquired ability', () => {
  const snapshot = hostSnapshot();
  snapshot.secretSeats[0] = { ...snapshot.secretSeats[0]!, trueRole: 'Alchemist' };
  const action: NightAction = { id: 'alchemist-receipt', actorId: 's1', roleId: 'Alchemist', cardRecipientId: 's1',
    stage: 'complete', status: 'done', cardStage: 'delivered', mode: 'M3', targets: [], roleTargets: [],
    targetCount: 0, roleCount: 0, eligiblePlayers: [], eligibleRoles: [],
    information: informationContent({ type: 'roleInPlay', role: 'witch' }, { id: 'info', channel: 'ability',
      messageType: 'roleInPlay', sourceRoleId: 'Alchemist', round: 1, playerIds: [], text: '女巫在场。' }) };
  const { container } = render(<ActionCard action={action} snapshot={snapshot} begin={() => {}} send={() => true} host now={0} />);
  expect(action.information?.text).toBe('你获得了女巫的能力。');
  expect(screen.getByRole('heading', { name: '炼金术士' })).toBeTruthy();
  expect(container.querySelector('.action-shell__role .role-icon img')?.getAttribute('src')).toBe('/char-avatar/Alchemist.webp');
  expect(container.querySelector('.action-shell__prompt')?.textContent).toBe('已告知1号 玩家1获得了以下角色的能力：');
  expect(screen.getByText('女巫')).toBeTruthy();
  expect(container.textContent).not.toContain('女巫在场');
});

it('tells an Alchemist player which ability was acquired without claiming that role is in play', () => {
  const snapshot = playerSnapshot({ myRole: { roleId: 'Alchemist', faction: 'good', abilityRoleId: 'Witch' } });
  const action: NightAction = { id: 'alchemist-receipt', actorId: 's1', roleId: 'Alchemist', cardRecipientId: 's1',
    stage: 'complete', status: 'done', cardStage: 'delivered', mode: 'M3', targets: [], roleTargets: [],
    targetCount: 0, roleCount: 0, eligiblePlayers: [], eligibleRoles: [],
    information: informationContent({ type: 'roleInPlay', role: 'witch' }, { id: 'info', channel: 'ability',
      messageType: 'roleInPlay', sourceRoleId: 'Alchemist', round: 1, playerIds: [], text: '女巫在场。' }) };
  const { container } = render(<ActionCard action={action} snapshot={snapshot} begin={() => {}} send={() => true} host={false} now={0} />);
  expect(screen.getByRole('heading', { name: '炼金术士' })).toBeTruthy();
  expect(container.querySelector('.action-shell__prompt')?.textContent).toBe('你获得了以下角色的能力：');
  expect(screen.getByText('女巫')).toBeTruthy();
  expect(container.textContent).not.toContain('女巫在场');
});
