// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Command, RoomSnapshot } from '../../src/features/game/model';
import { DeclarationReviewCard } from '../../src/features/game/day/DeclarationReviewCard';
import { hostSnapshot, targetAction } from '../fixtures/snapshots';

afterEach(cleanup);

const review = { id: 'shot', actor: 1, day: 1, claim: { type: 'slayer' as const, target: 2, intentId: 'shot' } };
const details = { id: 'shot', actor: 1, day: 1, stage: 'review' as const, actualRole: 'slayer', eligible: true, alive: true, drunk: false, poisoned: false };
const actual = { seat: 2, role: 'recluse', alignment: 'good' as const, team: 'outsider' as const };
const demon = { ...actual, team: 'demon' as const };
const minion = { ...actual, team: 'minion' as const };
const query = { id: 'read', targetSeat: 2, reading: 'team' as const, actual, candidates: [minion, demon, actual],
  scope: { queryId: 'shot', authorityRevision: 'board', actionId: 'reserved', askerSeat: 1, targetSeat: 2, reading: 'team' as const } };
const plan = { id: 'plan', authorityRevision: 'board', revision: 1, queries: [query] };

function mount(state: RoomSnapshot) {
  const send = vi.fn((_command: Command) => true);
  render(<DeclarationReviewCard snapshot={state} review={state.pendingDeclarationReview} send={send} begin={() => {}} now={0} />);
  return send;
}

it.each(['射杀成功', '射杀失败', '驳回'])('only sends the legal identity selected by %s, never a death command', label => {
  const send = mount(hostSnapshot({ pendingDeclarationReview: review, declarationReviewDetails: { ...details, registrationPlan: plan } }));
  const content = document.querySelector('.action-shell__choice')!;
  expect(content.textContent).toBe('2号 玩家2');
  expect(content.querySelector('.game-callout, fieldset, button')).toBeNull();
  expect(screen.getByLabelText('特殊提示').textContent).toContain('陌客');
  expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['驳回', '射杀成功', '射杀失败']);
  fireEvent.click(screen.getByRole('button', { name: label }));
  expect(send).toHaveBeenCalledExactlyOnceWith({
    type: 'reviewDeclaration', id: 'shot', actorId: '1', value: 1, yes: label !== '驳回',
    ...(label === '驳回' ? {} : { registration: { planId: 'plan', authorityRevision: 'board', revision: 1,
      choices: [{ queryId: 'read', identity: label === '射杀成功' ? demon : actual }] } }),
  });
});

it('does not turn several non-demon options into a false choice', () => {
  const spy = { ...minion, role: 'spy' };
  const registrationPlan = { ...plan, queries: [{ ...query, actual: spy, candidates: [{ ...spy, team: 'townsfolk' as const }, spy] }] };
  const send = mount(hostSnapshot({ pendingDeclarationReview: review, declarationReviewDetails: { ...details, registrationPlan } }));
  expect(screen.getByLabelText('特殊提示').textContent).toBe('当前行动不受任何特殊效果影响');
  fireEvent.click(screen.getByRole('button', { name: '确认射击' }));
  expect(send.mock.calls[0]?.[0].registration?.choices).toEqual([{ queryId: 'read', identity: spy }]);
});

it.each([
  { state: { poisoned: true }, text: '猎手已中毒' },
  { state: { drunk: true }, text: '猎手已醉酒' },
  { state: { actualRole: 'mayor', eligible: false }, text: '不具备猎手能力' },
])('only warns about an actual impediment: $text', ({ state, text }) => {
  mount(hostSnapshot({ pendingDeclarationReview: review, declarationReviewDetails: { ...details, ...state } }));
  expect(screen.getByLabelText('特殊提示').textContent).toContain(text);
  expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['驳回', '确认射击']);
});

it.each(['klutz', 'moonchild'])('lets the host resolve %s by alignment, not by final outcome', role => {
  const claim = role === 'klutz' ? { type: 'custom' as const, tag: role, text: '2' }
    : { type: 'moonchild' as const, target: 2, intentId: review.id };
  const evil = { ...actual, alignment: 'evil' as const };
  const registrationPlan = { ...plan, queries: [{ ...query, reading: 'alignment' as const,
    scope: { ...query.scope, reading: 'alignment' as const }, candidates: [actual, evil] }] };
  const send = mount(hostSnapshot({ pendingDeclarationReview: { ...review, claim },
    declarationReviewDetails: { ...details, actualRole: role, alive: false, registrationPlan } }));
  expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['驳回', '视为善良', '视为邪恶']);
  fireEvent.click(screen.getByRole('button', { name: '视为邪恶' }));
  expect(send.mock.calls[0]?.[0].registration?.choices).toEqual([{ queryId: 'read', identity: evil }]);
});

it.each([
  { ability: 'juggler', comparedRole: 'monk', allowed: [{ role: 'spy' }, { role: 'monk' }], label: '猜测正确' },
  { ability: 'alsaahir', allowed: [{ team: 'outsider' as const }, { team: 'demon' as const }], label: '视为恶魔' },
  { ability: 'cultleader', allowed: [{ alignment: 'good' as const }, { alignment: 'evil' as const }], label: '视为邪恶' },
])('answers the scoped $ability follow-up without approving the declaration twice', ({ ability, comparedRole, allowed, label }) => {
  const snapshot = hostSnapshot({ phase: 'day', declarationReviewDetails: { ...details, ability, stage: 'settling' } });
  const base = targetAction('Recluse');
  const action = { ...base, decision: { ...base.decision!, kind: 'storyteller' as const, type: 'registerPlayer' as const,
    registration: { abilityRole: ability, player: 2, allowed, comparedRole } } };
  const send = vi.fn(() => true);
  render(<DeclarationReviewCard snapshot={snapshot} processingAction={action} send={send} begin={() => {}} now={0} />);
  expect(screen.queryByRole('button', { name: '驳回' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: label }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'answer', actionId: action.id, answer: allowed[1] });
});
