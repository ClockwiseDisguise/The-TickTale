// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { storytellerDetails } from '../../src/features/game/actions/storytellerDetails';
import { hostSnapshot, playerSnapshot, targetAction } from '../fixtures/snapshots';

afterEach(cleanup);
const ruling = { informationOverride: 'atheist' };
const props = { send: vi.fn(), begin: () => {}, now: 0 };

it('调查员可告知一对玩家或无人信息，只有说书人能看到真值及原因', () => {
  const action = targetAction('Investigator');
  const truth = { type: 'noMinions' as const };
  action.decision = { ...action.decision!, kind: 'storyteller', ownerSeat: undefined, type: 'informationPlan',
    reference: { ...ruling, reason: 'information', truth },
    informationPlan: { type: 'informationPlan', registrationVariants: [], plan: {
      id: 'plan', actionId: action.id, revision: 1, defaultVariantByOption: {},
      options: [{ id: 'none', registrationVariantIds: [], message: truth },
        { id: 'pair', registrationVariantIds: [], message: { type: 'twoPlayersOneRole', players: [{ seat: 2 }, { seat: 4 }], role: 'poisoner' } }],
    } } };
  const view = render(<ActionCard {...props} action={action} host snapshot={hostSnapshot()} />);
  const note = screen.getByLabelText('特殊提示').textContent;
  expect(note).toMatch(/无神论者.*真实.*错误/);
  expect(note).not.toMatch(/醉酒|中毒/);
  const absent = screen.getByText('真').closest('button')!;
  expect(absent.getAttribute('aria-description')).toBe('真实结果');
  fireEvent.click(absent);
  expect(screen.getByRole('button', { name: '确认发送' }).hasAttribute('disabled')).toBe(false);
  view.rerender(<ActionCard {...props} action={action} host={false} snapshot={playerSnapshot()} />);
  expect(view.container.textContent).toBe('');
});

it('博学者编辑和历史均显示自由裁定，不误报醉毒', () => {
  const action = targetAction('Savant');
  action.decision = { ...action.decision!, kind: 'storyteller', ownerSeat: undefined, type: 'savantInformation',
    reference: ruling, savantInformation: { type: 'savantInformation', truthPolicy: 'unrestricted' } };
  render(<ActionCard {...props} action={action} host snapshot={hostSnapshot()} />);
  const note = screen.getByLabelText('特殊提示').textContent;
  expect(note).toMatch(/无神论者.*两条信息.*真假不限/);
  expect(note).not.toMatch(/醉酒|中毒/);
  expect(storytellerDetails({
    viewer: 'storyteller', actorSeat: 1, displayRoleId: 'savant', cardId: 'c', actionId: 'a', groupId: 'g', stepIndex: 1,
    phaseKey: 'D1', family: 'editor', stage: 'settled', revision: 2, canSubmit: false,
    content: { type: 'information', message: { type: 'savantStatements', statements: ['第一条', '第二条'] } },
    storytellerDetails: { questionType: 'savantInformation', reference: { ...ruling, truths: [true, true] }, specialHints: ['本次信息政策：unrestricted'] },
  }, id => id, String)).toEqual([note]);
});
