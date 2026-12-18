// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ActionCardDto } from '@ticktale/protocol';
import { informationHistoryEffects } from '../../src/features/game/actions/informationEffects';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { hostSnapshot, playerSnapshot, targetAction } from '../fixtures/snapshots';

afterEach(cleanup);
it('previews both fortune teller targets before the storyteller selects an answer', () => {
  const action = targetAction('Fortuneteller');
  action.decision = { ...action.decision!, kind: 'storyteller', type: 'informationPlan', ownerSeat: undefined,
    informationPlan: { type: 'informationPlan', registrationVariants: [], plan: { id: 'plan', revision: 1, actionId: action.id,
      options: [true, false].map(yes => ({ id: String(yes), registrationVariantIds: [],
        message: { type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 3 }], yes } })),
      defaultVariantByOption: {} } } };
  render(<ActionCard action={action} host snapshot={hostSnapshot()} send={vi.fn()} begin={() => {}} now={0} />);
  const preview = screen.getByLabelText('告知预览');
  expect(preview.querySelectorAll('[role="listitem"] .information-token')).toHaveLength(2);
  expect(preview.querySelector('.game-seat--empty')?.textContent).toBe('');
  expect(screen.queryByText(/选择后预览|待选择/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '是' }));
  expect(screen.getByText('有')).toBeTruthy();
  expect(screen.getByText('有').closest('.information-card')!.querySelector('.game-seat--empty')).toBeNull();
  expect(screen.getByText('有').closest('.information-card')!.querySelectorAll('.information-token')).toHaveLength(3);
  expect(screen.queryByText('待选择')).toBeNull();
});

const effects = () => screen.getByLabelText('特殊提示').textContent;
const none = '当前行动不受任何特殊效果影响';
const count = (count: number) => ({ type: 'evilNeighborCount' as const, count });
const change = (seat: number) => ({ targetSeat: seat, reading: 'alignment' as const, role: 'custom', team: 'townsfolk' as const, alignment: 'evil' as const });

it('offers an empty execution alongside selectable player and role tokens', () => {
  const action = targetAction('Undertaker');
  action.decision = { ...action.decision!, kind: 'storyteller', ownerSeat: undefined, type: 'informationPlan',
    reference: { reason: 'malady', truth: { type: 'noExecutionToday' } },
    informationPlan: { type: 'informationPlan', registrationVariants: [], plan: { id: 'plan', revision: 1, actionId: action.id,
      options: [{ id: 'none', registrationVariantIds: [], message: { type: 'noExecutionToday' } },
        ...[1, 2].map(seat => ({ id: String(seat), registrationVariantIds: [],
          message: { type: 'executedRole' as const, player: { seat }, role: 'chef' } }))], defaultVariantByOption: {} } } };
  render(<ActionCard action={action} host snapshot={hostSnapshot()} send={vi.fn()} begin={() => {}} now={0} />);
  expect(screen.getByRole('button', { name: '选择 1 名玩家' })).toBeTruthy();
  expect(screen.queryByRole('radio')).toBeNull();
  const none = screen.getByRole('button', { name: /没有玩家死于处决|无人死于处决/ });
  expect(none.contains(screen.getByText('真'))).toBe(true);
  fireEvent.click(none);
  expect(screen.getByRole('button', { name: '确认发送' }).hasAttribute('disabled')).toBe(false);
});

it('explains only the variant that will be submitted, clearing the explanation on reselect', () => {
  const action = targetAction('Empath');
  action.decision = { ...action.decision!, kind: 'storyteller', ownerSeat: undefined, type: 'informationPlan',
    reference: { reason: 'information', truth: count(0), registrationResults: [count(1)], interferenceSources: [{ seat: 7, roleId: 'imp' }] },
    informationPlan: { type: 'informationPlan', plan: { id: 'plan', revision: 2, actionId: action.id,
      options: [{ id: 'one', message: count(1), registrationVariantIds: ['a', 'b'] },
        { id: 'zero', message: count(0), registrationVariantIds: ['normal'] }],
      defaultVariantByOption: { one: 'b', zero: 'normal' } },
      registrationVariants: [{ id: 'a', changes: [change(2)] }, { id: 'b', changes: [change(3)] }, { id: 'normal', changes: [] }] } };
  const send = vi.fn(() => true);
  render(<ActionCard action={action} host snapshot={hostSnapshot()} send={send} begin={() => {}} now={0} />);
  expect(effects()).toBe(none);
  fireEvent.click(screen.getByRole('button', { name: '1' }));
  expect(effects()).toBe('3号 玩家3被视为邪恶，这次结果由“0”变为“1”。');
  const truth = screen.getByRole('button', { name: '0（真实结果）' });
  expect(truth.getAttribute('aria-pressed')).toBe('false');
  expect(truth.contains(screen.getByText('真'))).toBe(true);
  fireEvent.click(truth);
  expect(effects()).toBe(none);
  fireEvent.click(screen.getByRole('button', { name: '1' }));
  fireEvent.click(screen.getByRole('button', { name: '确认发送' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'answer', actionId: action.id,
    answer: { planId: 'plan', revision: 2, optionId: 'one', registrationVariantId: 'b' } });
});

it('checks the delivered result on replay and does not copy the information penalty to the choice', () => {
  const card: Extract<ActionCardDto, { viewer: 'storyteller' }> = {
    viewer: 'storyteller', actorSeat: 1, displayRoleId: 'empath', cardId: 'card', actionId: 'a', groupId: 'g', stepIndex: 1,
    phaseKey: 'N1', family: 'value', stage: 'settled', revision: 2, canSubmit: false, content: { type: 'information', message: count(1) },
    storytellerDetails: { questionType: 'informationPlan', reference: { reason: 'information', truth: count(0), registrationResults: [count(1)] },
      registration: [{ type: 'registration.resolved', seat: 2, askerSeat: 1, reading: 'alignment',
        before: { role: 'custom', team: 'townsfolk', alignment: 'good' }, after: { role: 'custom', team: 'townsfolk', alignment: 'evil' } }] },
  };
  const read = () => informationHistoryEffects(card, id => id, seat => `${seat}号`);
  expect(read()).toEqual(['2号被视为邪恶，这次结果由“0”变为“1”。']);
  card.content = { type: 'information', message: count(0) };
  expect(read()).toEqual([]);
  card.storytellerDetails = { questionType: 'choosePlayer', actualResult: { type: 'action.resolved', role: 'fortuneteller',
    abilityKey: 'divination', reason: 'impaired', outcome: 'ineffective', referenceMessage: { type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 3 }], yes: false } } };
  card.content = { type: 'selection', seats: [2, 3], roles: [] };
  expect(read()).toEqual([]);
});

it('names the Drunk as the actor and explains the perceived Chef role only to the storyteller', () => {
  const action = { ...targetAction('Chef'), ownerRoleId: 'Drunk' };
  action.decision = { ...action.decision!, kind: 'storyteller', ownerSeat: undefined, type: 'informationPlan',
    reference: { reason: 'malady', impairment: 'drunk', truth: { type: 'evilNeighborPairs', count: 1 } }, informationPlan: { type: 'informationPlan', registrationVariants: [],
      plan: { id: 'plan', actionId: action.id, revision: 1, defaultVariantByOption: {},
        options: [0, 1].map(count => ({ id: String(count), message: { type: 'evilNeighborPairs', count }, registrationVariantIds: [] })) } } };
  const props = { action, send: () => true, begin: () => {}, now: 0 };
  const view = render(<ActionCard {...props} host snapshot={hostSnapshot()} />);
  expect(screen.getByRole('heading').textContent).toBe('酒鬼');
  expect(view.container.textContent).toContain('1号玩家以为自己是厨师。要告诉他有几对相邻的邪恶玩家？');
  expect(effects()).toBe('该玩家醉酒，本次可以给出错误信息。');
  expect(screen.getByText('真')).toBeTruthy();
  view.rerender(<ActionCard {...props} host={false} snapshot={playerSnapshot()} />);
  expect(view.container.textContent).not.toMatch(/酒鬼|醉酒|以为|真/);
});

it('keeps the Steward prompt neutral when Vortox requires false information', () => {
  const action = targetAction('Steward');
  action.decision = { ...action.decision!, kind: 'storyteller', ownerSeat: undefined, type: 'informationPlan',
    reference: { reason: 'vortox' }, informationPlan: { type: 'informationPlan', registrationVariants: [],
      plan: { id: 'plan', actionId: action.id, revision: 1, defaultVariantByOption: {},
        options: [2, 3].map(seat => ({ id: String(seat), message: { type: 'stewardPlayer', player: { seat } }, registrationVariantIds: [] })) } } };
  const { container } = render(<ActionCard action={action} host snapshot={hostSnapshot()} send={() => true} begin={() => {}} now={0} />);
  expect(container.querySelector('.action-shell__prompt')?.textContent).toBe('请选择一名要告诉事务官的玩家。');
  expect(effects()).toContain('涡流在场');
});

it('keeps Mathematician evidence beside the single ruling and out of player views', () => {
  const action = targetAction('Mathematician');
  action.decision = { ...action.decision!, kind: 'storyteller', ownerSeat: undefined, type: 'subjectiveInformation',
    reference: { candidates: [2], evidence: [{ seat: 3, reason: '需核对保护效果。', certainty: 'assisted' }] },
    subjectiveInformation: { type: 'subjectiveInformation', references: [0, 1, 2].map(count => ({ type: 'abilityMalfunctionCount', count })), policy: 'truthful' } };
  const props = { action, send: () => true, begin: () => {}, now: 0 };
  const view = render(<ActionCard {...props} host snapshot={hostSnapshot()} />);
  expect(effects()).toBe(none);
  expect(screen.getByLabelText('计数依据').textContent).toMatch(/玩家2.*玩家3.*待裁定.*需核对保护效果/);
  fireEvent.click(screen.getByRole('radio', { name: '1 人' }));
  expect(screen.getAllByRole('radio', { name: '1 人', checked: true })).toHaveLength(1);
  expect(screen.getByRole('radio', { name: '1 人' }).parentElement?.textContent).toBe('1');
  view.rerender(<ActionCard {...props} host={false} snapshot={playerSnapshot()} />);
  expect(view.container.textContent).toBe('');
});
