// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Command, RoomSnapshot } from '../../src/features/game/model';
import { DeclarationReviewCard } from '../../src/features/game/day/DeclarationReviewCard';
import { hostSnapshot, targetAction } from '../fixtures/snapshots';
import { journalEntry } from '../fixtures/journal';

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

function footerButtons() {
  return within(document.querySelector('.action-shell__footer') as HTMLElement).getAllByRole('button').map(button => button.textContent);
}

it.each(['射杀成功', '射杀失败', '驳回'])('only sends the legal identity selected by %s, never a death command', label => {
  const send = mount(hostSnapshot({ pendingDeclarationReview: review, declarationReviewDetails: { ...details, registrationPlan: plan } }));
  const content = document.querySelector('.action-shell__choice')!;
  expect(content.textContent).toBe('2号 玩家2');
  expect(content.querySelector('.game-callout, fieldset, button')).toBeNull();
  expect(screen.getByLabelText('特殊提示').textContent).toContain('陌客');
  expect(footerButtons()).toEqual(['驳回', '射杀成功', '射杀失败']);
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
  const command = send.mock.calls[0]?.[0];
  expect(command?.type === 'reviewDeclaration' ? command.registration?.choices : undefined).toEqual([{ queryId: 'read', identity: spy }]);
});

it.each([
  { state: { poisoned: true }, text: '猎手已中毒' },
  { state: { drunk: true }, text: '猎手已醉酒' },
  { state: { actualRole: 'mayor', eligible: false }, text: '不具备猎手能力' },
])('only warns about an actual impediment: $text', ({ state, text }) => {
  mount(hostSnapshot({ pendingDeclarationReview: review, declarationReviewDetails: { ...details, ...state } }));
  expect(screen.getByLabelText('特殊提示').textContent).toContain(text);
  expect(footerButtons()).toEqual(['驳回', '确认射击']);
});

it.each(['klutz', 'moonchild'])('lets the host resolve %s by alignment, not by final outcome', role => {
  const claim = role === 'klutz' ? { type: 'custom' as const, tag: role, text: '2' }
    : { type: 'moonchild' as const, target: 2, intentId: review.id };
  const evil = { ...actual, alignment: 'evil' as const };
  const registrationPlan = { ...plan, queries: [{ ...query, reading: 'alignment' as const,
    scope: { ...query.scope, reading: 'alignment' as const }, candidates: [actual, evil] }] };
  const send = mount(hostSnapshot({ pendingDeclarationReview: { ...review, claim },
    declarationReviewDetails: { ...details, actualRole: role, alive: false, registrationPlan } }));
  expect(footerButtons()).toEqual(['驳回', '视为善良', '视为邪恶']);
  fireEvent.click(screen.getByRole('button', { name: '视为邪恶' }));
  const command = send.mock.calls[0]?.[0];
  expect(command?.type === 'reviewDeclaration' ? command.registration?.choices : undefined).toEqual([{ queryId: 'read', identity: evil }]);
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
  expect(document.querySelector('.action-shell__prompt')?.textContent).toContain('2 号');
  if (ability !== 'juggler') expect(screen.getByLabelText('特殊提示').textContent).toBe('当前行动不受任何特殊效果影响');
  fireEvent.click(screen.getByRole('button', { name: label }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'answer', actionId: action.id, answer: allowed[1] });
});

it.each([
  { target: 2, teams: ['outsider', 'demon'], effect: '指认 2 号是恶魔' },
  { target: 3, teams: ['outsider', 'demon'], effect: '没有指认 2 号' },
  { target: 2, teams: ['outsider', 'minion'], effect: '当前行动不受任何特殊效果影响' },
] as const)('compares the authorized team options with the original Alsaahir claim ($effect)', ({ target, teams, effect }) => {
  const pending = { ...review, claim: { type: 'teamGuess' as const, guesses: [{ target, team: 'demon' as const }] } };
  const state = hostSnapshot({ phase: 'day', declarationReviewDetails: { ...details, ability: 'alsaahir', actualRole: 'alsaahir' } });
  const props = { send: vi.fn(() => true), begin() {}, now: 0 };
  const view = render(<DeclarationReviewCard snapshot={state} review={pending} {...props} />);
  fireEvent.click(screen.getByRole('button', { name: '确认指认' }));
  const settling = { ...state, declarationReviewDetails: { ...state.declarationReviewDetails!, stage: 'settling' as const } };
  view.rerender(<DeclarationReviewCard snapshot={settling} {...props} />);
  expect(screen.getByRole('status').textContent).toBe('等待声明结果');
  expect(screen.getByRole('region', { name: '指认的玩家' }).textContent).toContain(`${target}号`);
  const base = targetAction('Recluse');
  const action = { ...base, decision: { ...base.decision!, kind: 'storyteller' as const, type: 'registerPlayer' as const,
    registration: { abilityRole: 'alsaahir', player: 2, allowed: teams.map(team => ({ team })) } } };
  view.rerender(<DeclarationReviewCard snapshot={settling} processingAction={action} {...props} />);
  expect(screen.getByLabelText('特殊提示').textContent).toContain(effect);
});

it('only explains a Cultleader refusal for this invitation and preserves the original identity answer', () => {
  const pending = { ...review, claim: { type: 'custom' as const, tag: 'cultleader', text: '请加入我的教派。' } };
  const decline = (seq: number) => journalEntry(seq, { type: 'group-choice.resolved', visibility: 'public',
    groupId: `group-${seq}`, seat: 2, value: 'decline' }, { day: 1, phase: 'day' });
  const state = hostSnapshot({ phase: 'day', journal: [decline(1)],
    declarationReviewDetails: { ...details, ability: 'cultleader', actualRole: 'cultleader' } });
  const props = { send: vi.fn(() => true), begin() {}, now: 0 };
  const view = render(<DeclarationReviewCard snapshot={state} review={pending} {...props} />);
  fireEvent.click(screen.getByRole('button', { name: '确认邀请' }));
  const settling = { ...state, declarationReviewDetails: { ...state.declarationReviewDetails!, stage: 'settling' as const } };
  const base = targetAction('Recluse');
  const allowed = [actual, { ...actual, alignment: 'evil' as const }];
  const action = { ...base, decision: { ...base.decision!, kind: 'storyteller' as const, type: 'registerPlayer' as const,
    registration: { abilityRole: 'cultleader', player: 2, allowed } } };
  view.rerender(<DeclarationReviewCard snapshot={settling} processingAction={action} {...props} />);
  expect(screen.getByLabelText('特殊提示').textContent).toBe('当前行动不受任何特殊效果影响');
  view.rerender(<DeclarationReviewCard snapshot={{ ...settling, journal: [decline(1), decline(2)] }} processingAction={action} {...props} />);
  expect(screen.getByLabelText('特殊提示').textContent).toContain('2 号没有入教');
  fireEvent.click(screen.getByRole('button', { name: '视为邪恶' }));
  expect(props.send).toHaveBeenLastCalledWith({ type: 'answer', actionId: action.id, answer: allowed[1] });
});
