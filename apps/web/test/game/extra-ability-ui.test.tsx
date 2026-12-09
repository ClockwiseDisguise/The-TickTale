// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MyRolePanel } from '../../src/features/game/panels/MyRolePanel';
import { DecisionsPanel } from '../../src/features/game/panels/DecisionsPanel';
import { roleReadOnlyPrompt } from '../../src/features/game/actions/rolePresentation';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { informationContent } from '../../src/features/game/journal/journalRendering';
import type { NightAction } from '../../src/features/game/model';
import { hostSnapshot, playerSnapshot, room as fixtureRoom } from '../fixtures/snapshots';

const playerRoom = { ...fixtureRoom, viewer: 'player' as const, profile: { ...fixtureRoom.profile, id: 'p1' } };
const stRoom = { ...fixtureRoom, viewer: 'storyteller' as const };

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('renders extra abilities strip between two dotted rules in MyRolePanel', () => {
  const snapshot = playerSnapshot({
    phase: 'day',
    round: 2,
    myRole: { roleId: 'Hermit', faction: 'good', abilityRoleIds: ['Recluse', 'Saint'] },
  });
  const { container } = render(
    <MyRolePanel room={playerRoom} snapshot={snapshot} send={() => true} begin={() => {}} now={0} />,
  );
  const strip = screen.getByLabelText('当前拥有的额外能力');
  expect(strip.querySelectorAll('.my-role-abilities__rule').length).toBe(2);
  expect(within(strip).getByText('你当前拥有的能力为')).toBeTruthy();
  expect(within(strip).getByText('陌客')).toBeTruthy();
  expect(within(strip).getByText('圣徒')).toBeTruthy();
  expect(strip.querySelectorAll('.role-icon').length).toBe(2);
  expect(container.querySelector('.my-role-summary')?.textContent).not.toContain('已获得');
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
});

it('keeps original role on storyteller queue tab and action card with actor ability lead-in copy', () => {
  const base = hostSnapshot({ phase: 'night', round: 2 });
  const targetSeat = base.seats[1]!;
  const secretSeats = base.secretSeats.map(seat =>
    seat.id === targetSeat.id ? { ...seat, trueRole: 'Philosopher' } : seat,
  );
  const snapshot = {
    ...base,
    secretSeats,
    queue: [{
      id: 'q-phil-empath', actionId: 'a-phil-2', actorId: targetSeat.id, roleId: 'Empath',
      mode: 'M3' as const, stage: 'complete' as const, status: 'done' as const, cardStage: 'delivered' as const,
      targets: [], roleTargets: [], targetCount: 0, roleCount: 0, eligiblePlayers: [], eligibleRoles: [],
      information: {
        id: 'i-phil-empath', channel: 'ability' as const, messageType: 'evilNeighborCount' as const,
        sourceRoleId: 'Empath', round: 2, playerIds: [], value: 1, text: '相邻存活玩家中有 1 名邪恶玩家。',
      },
    }],
  };
  const { container } = render(
    <DecisionsPanel room={stRoom} snapshot={snapshot} send={() => true} begin={() => {}} now={0} confirm={() => {}} />,
  );
  const tab = screen.getByRole('tab', { name: '哲学家' });
  expect(tab).toBeTruthy();
  fireEvent.click(tab);
  expect(screen.getByRole('heading', { name: '哲学家' })).toBeTruthy();
  expect(container.querySelector('.action-shell__ability-lead')?.textContent).toContain('正在使用共情者的能力，');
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

it('formats Alchemist and Preacher receipt prompts accurately', () => {
  const base: Omit<NightAction, 'information'> = {
    id: 'a-receipt', actorId: '1', roleId: 'Alchemist', mode: 'M3', stage: 'complete', status: 'done', cardStage: 'delivered',
    targets: [], roleTargets: [], targetCount: 0, roleCount: 0, eligiblePlayers: [], eligibleRoles: [],
  };
  const alchemistAction: NightAction = {
    ...base,
    information: {
      id: 'i-alch', channel: 'ability', messageType: 'roleInPlay', sourceRoleId: 'Alchemist',
      round: 1, playerIds: [], roleId: 'Poisoner', text: '投毒者在场。',
    },
  };
  expect(roleReadOnlyPrompt(alchemistAction, 'player')).toBe('你获得了投毒者的能力：');
  expect(roleReadOnlyPrompt(alchemistAction, 'storyteller')).toBe('已向该玩家告知其获得了投毒者的能力。');

  const preacherAction: NightAction = {
    ...base,
    roleId: 'Preacher',
    information: {
      id: 'i-preach', channel: 'ability', messageType: 'preacherChosen', sourceRoleId: 'Preacher',
      round: 1, playerIds: [], text: '你被传教士选中，失去了能力。',
    },
  };
  expect(roleReadOnlyPrompt(preacherAction, 'player')).toBe('你被传教士选中，失去了能力。');
  expect(roleReadOnlyPrompt(preacherAction, 'storyteller')).toBe('已告知该玩家被传教士选中并失去了能力。');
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
  expect(container.querySelector('.action-shell__prompt')?.textContent).toBe('已向1号 玩家1告知其获得了女巫的能力。');
  expect(container.textContent).not.toContain('女巫在场');
});
