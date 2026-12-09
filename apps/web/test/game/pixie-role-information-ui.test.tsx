// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { BeginSelection } from '../../src/features/game/selection/types';
import type { NightAction } from '../../src/features/game/model';
import { composeStorytellerTimeline } from '../../src/features/game/actions/storytellerTimeline';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { hostSnapshot, targetAction } from '../fixtures/snapshots';

afterEach(cleanup);

it('Pixie selects and sends one authorized role without a player slot or a second decision', () => {
  const base = targetAction('Pixie');
  const item = { ...base, stage: 'decision' as const, eligiblePlayers: [], decision: { ...base.decision!, kind: 'storyteller' as const,
    ownerSeat: undefined, type: 'informationPlan' as const, informationPlan: { type: 'informationPlan' as const,
      plan: { id: 'pixie-plan', revision: 1, actionId: base.id, defaultVariantByOption: {}, options: [
        { id: 'chef', message: { type: 'roleInPlay' as const, role: 'chef' }, registrationVariantIds: [] },
        { id: 'monk', message: { type: 'roleInPlay' as const, role: 'monk' }, registrationVariantIds: [] },
      ] }, registrationVariants: [] } } };
  const send = vi.fn(() => true);
  let selection: Parameters<BeginSelection>[0] | undefined;
  render(<ActionCard action={item} snapshot={hostSnapshot()} host begin={request => { selection = request; }} send={send} now={0} />);
  expect(screen.queryByRole('button', { name: /选择.*玩家/ })).toBeNull();
  expect((screen.getByRole('button', { name: '确认发送' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '选择告知角色' }));
  expect(selection!.kind).toBe('roles');
  expect(selection!.eligible).toEqual(['chef', 'monk']);
  expect(selection!.initialSelected).toEqual([]);
  act(() => selection!.complete(['monk']));
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '确认发送' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'answer', actionId: item.id,
    answer: { planId: 'pixie-plan', revision: 1, optionId: 'monk' } });
});

it('Pixie keeps the completed role plan and delivered receipt on one storyteller card', () => {
  const base = targetAction('Pixie');
  const message = { type: 'roleInPlay' as const, role: 'monk' };
  const completed: NightAction = { ...base, id: 'pixie-plan-card', actionId: 'pixie-first-night', groupId: 'pixie-night',
    phaseKey: 'N1', stepIndex: 0, stage: 'complete', status: 'done', canAnswer: false, cardStage: 'completed',
    decision: undefined, decisionKind: 'storyteller', decisionType: 'informationPlan', targets: [], roleTargets: [],
    content: { type: 'information', message } };
  const receipt: NightAction = { ...completed, id: 'pixie-receipt', stepIndex: 1, cardStage: 'delivered',
    decisionKind: undefined, decisionType: undefined,
    information: { id: 'pixie-info', actionId: 'pixie-first-night', channel: 'ability', sourceRoleId: 'Pixie',
      phaseKey: 'N1', round: 1, messageType: 'roleInPlay', playerIds: [], roleId: 'Monk', text: '僧侣在场。' } };
  const timeline = composeStorytellerTimeline([completed, receipt], hostSnapshot().seats);
  expect(timeline).toHaveLength(1);
  expect(timeline[0]!.sourceIds).toEqual(['pixie-plan-card', 'pixie-receipt']);
  expect(timeline[0]!.action.targets).toEqual([]);
  expect(timeline[0]!.action.information).toEqual(receipt.information);
});
