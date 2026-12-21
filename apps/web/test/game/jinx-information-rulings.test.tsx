// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { GameInformation } from '@ticktale/core';
import type { DecisionDto } from '@ticktale/protocol';
import { informationHistoryEffects, informationPlanEffects } from '../../src/features/game/actions/informationEffects';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { hostSnapshot, playerSnapshot, targetAction } from '../fixtures/snapshots';

afterEach(cleanup);
const name = (seat: number) => `${seat}号`;
const role = (id: string) => id;
const plan = (message: GameInformation): NonNullable<DecisionDto['informationPlan']> => ({ type: 'informationPlan', registrationVariants: [],
  plan: { id: 'p', actionId: 'a', revision: 1, defaultVariantByOption: {}, options: [{ id: 'o', message, registrationVariantIds: [] }] } });

it('向主持区分熊孩子的强制错误、酿酒师的指定值与同时冲突', () => {
  const form = plan({type:'zhifuDeath',yes:true});
  const notes = (reference:unknown) => informationPlanEffects(form,reference,form.plan.options[0],undefined,'知府',role,name).join('');
  expect(notes({reason:'niangjiushi'})).toContain('酿酒师已指定');
  const conflict = notes({reason:'xionghaizi',conflictingBrew:{type:'zhifuDeath',yes:false}});
  expect(conflict).toContain('熊孩子');
  expect(conflict).toContain('冲突');
  expect(conflict).not.toContain('涡流');
});

it.each([false, true])('只在贤者所选组合不含真正恶魔时说明认知，并与回看一致（含真正恶魔 %s）', includesKiller => {
  const message: GameInformation = { type: 'demonKillerAmongTwo', players: [{ seat: 2 }, { seat: includesKiller ? 3 : 4 }] };
  const reference = { reason: 'information', killerSeat: 3, registeredKillers: [2] };
  const form = plan(message);
  const effects = informationPlanEffects(form, reference, form.plan.options[0], undefined, '贤者', role, name);
  expect(effects).toEqual(includesKiller ? [] : ['2号这次被视为恶魔，因此可以告知这两名玩家。']);
  expect(informationHistoryEffects({ viewer: 'storyteller', actorSeat: 1, displayRoleId: 'sage', cardId: 'card', actionId: 'a',
    groupId: 'g', stepIndex: 1, phaseKey: 'N1', family: 'value', stage: 'settled', revision: 2, canSubmit: false,
    content: { type: 'information', message }, storytellerDetails: { questionType: 'informationPlan', reference } }, role, name)).toEqual(effects);
  expect(informationPlanEffects(form, { ...reference, reason: 'malady' }, form.plan.options[0], undefined, '贤者', role, name).join('')).not.toContain('2号');
});

it('侍女只在预计醒来改变结果时说明，玩家侧看不到依据', () => {
  const action = targetAction('Chambermaid');
  const form = plan({ type: 'wokeCount', count: 1 });
  action.decision = { ...action.decision!, kind: 'storyteller', type: 'informationPlan', ownerSeat: undefined,
    reference: { reason: 'information', expectedWakes: [2] }, informationPlan: { ...form, plan: { ...form.plan, defaultOptionId: 'o' } } };
  const props = { action, send: () => true, begin: () => {}, now: 0 };
  const view = render(<ActionCard {...props} host snapshot={hostSnapshot()} />);
  expect(screen.getByLabelText('特殊提示').textContent).toContain('预计今晚稍后');
  expect(screen.getByRole('button', { name: '1', pressed: true })).toBeTruthy();
  expect(view.container.querySelector('.information-plan__divider')).toBeNull();
  view.rerender(<ActionCard {...props} host={false} snapshot={playerSnapshot()} />);
  expect(view.container.textContent).toBe('');
});

it('涡流下只有因预计醒来才可告知的错误数字附带预计醒来说明', () => {
  const reference = { reason: 'vortox', truth: { type: 'wokeCount', count: 1 }, expectedWakes: [2] };
  const effects = (count: number) => {
    const form = plan({ type: 'wokeCount', count });
    return informationPlanEffects(form, reference, form.plan.options[0], undefined, '侍女', role, name);
  };
  expect(effects(0).join('')).toContain('预计今晚稍后');
  expect(effects(2)).toEqual(['涡流在场，这次必须给出错误的数字。']);
});

it('贤者的认知裁定只展示两种有效结果，提交原始授权选项', () => {
  const action = targetAction('Recluse');
  const allowed = [{ role: 'recluse', team: 'outsider' as const }, { role: 'imp', team: 'demon' as const }];
  action.decision = { ...action.decision!, kind: 'storyteller', type: 'registerPlayer', ownerSeat: undefined,
    registration: { abilityRole: 'sage', player: 2, allowed } };
  const send = vi.fn(() => true);
  const props = { action, send, begin: () => {}, now: 0 };
  const view = render(<ActionCard {...props} host snapshot={hostSnapshot()} />);
  expect(screen.queryByRole('button', { name: '选择视作的角色' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '视为恶魔' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'answer', actionId: action.id, answer: allowed[1] });
  view.rerender(<ActionCard {...props} host={false} snapshot={playerSnapshot()} />);
  expect(view.container.textContent).toBe('');
});

it('数学家已计入的玩家不再追问，错误信息和未决行为各显示一次', () => {
  const action = targetAction('Mathematician');
  const mismatch = { seat: 2, certainty: 'automatic', reason: '实际得到 1。' };
  action.decision = { ...action.decision!, kind: 'storyteller', type: 'subjectiveInformation', ownerSeat: undefined,
    subjectiveInformation: { type: 'subjectiveInformation', policy: 'truthful', references: [0, 1, 2].map(count => ({ type: 'abilityMalfunctionCount', count })) },
    reference: { candidates: [2, 2], evidence: [mismatch, mismatch, { seat: 2, certainty: 'assisted', reason: '重复核对。' },
      { seat: 3, certainty: 'assisted', reason: '保护应生效吗？' }] } };
  render(<ActionCard action={action} host snapshot={hostSnapshot()} send={() => true} begin={() => {}} now={0} />);
  const text = screen.getByLabelText('计数依据').textContent!;
  expect(text).toContain('已计入 1 人');
  expect(text).not.toContain('重复核对');
  expect(text.match(/实际得到/g)).toHaveLength(1);
  expect(text.match(/待裁定/g)).toHaveLength(1);
});

it('食人族旧记录只核定次数，列出猜测对象与角色', () => {
  const action = targetAction('Cannibal');
  action.decision = { ...action.decision!, kind: 'storyteller', type: 'information', ownerSeat: undefined,
    prompt: '按猜测时的身份判断，2号猜对了几次？',
    reference: { reason: 'inheritedJuggler', guesses: [{ target: 3, role: 'imp' }] },
    information: { type: 'information', shape: 'number', field: 'count', min: 0, max: 1, targets: [3], editable: true,
      value: { type: 'jugglerCount', count: 0 } } };
  const send = vi.fn(() => true);
  render(<ActionCard action={action} host snapshot={hostSnapshot()} send={send} begin={() => {}} now={0} />);
  expect(screen.getByText(/玩家3是小恶魔/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: '确认发送' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '1' }));
  fireEvent.click(screen.getByRole('button', { name: '确认次数' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'answer', actionId: action.id, answer: { type: 'jugglerCount', count: 1 } });
});
