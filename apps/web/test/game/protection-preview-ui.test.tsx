// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { hostSnapshot, targetAction } from '../fixtures/snapshots';

afterEach(cleanup);

it('限的说书人确认卡按拦截、换角、中毒的顺序提示，不把未判定的效果写成无影响', () => {
  const action = targetAction('Xaan');
  action.decision = { ...action.decision!, kind: 'storyteller', ownerSeat: undefined, type: 'confirmation',
    reference: { action: 'poison', targets: [1, 2, 3], checkHeshang: true, checkWudaozhe: true } };
  render(<ActionCard action={action} snapshot={hostSnapshot()} host begin={() => {}} send={vi.fn()} now={0} />);
  expect(screen.getByLabelText('特殊提示').textContent).toMatch(/和尚.*黎明.*悟道者.*换角.*中毒/);
});

function open(reference: {state?:string; protected?:boolean; reasons?:{sourceSeat:number; roleId:string}[]}) {
  const action = targetAction('Imp');
  action.decision = { ...action.decision!, kind:'storyteller', ownerSeat:undefined, type:'confirmation', reference:{action:'kill', targets:[2], ...reference} };
  const send = vi.fn(() => true);
  render(<ActionCard action={action} snapshot={hostSnapshot()} host begin={() => {}} send={send} now={0} />);
  return { action, send };
}

it('asks for the pending ruling without claiming a protection before it is decided', () => {
  open({state:'needsRuling', protected:false});
  expect(document.querySelector('.action-shell__prompt')?.textContent).toContain('请确认本次死亡目标');
  expect(screen.getByLabelText('特殊提示').textContent).toBe('当前行动不受任何特殊效果影响');
});

it.each([
  { name:'known protection is authoritative without the compatibility flag', reference:{state:'knownProtected'}, message:/目标当前受到保护/, absent:/需裁定|当前行动不受任何特殊效果影响/ },
  { name:'known absence overrides an obsolete compatibility flag', reference:{state:'knownUnprotected', protected:true}, message:/当前行动不受任何特殊效果影响/, absent:/目标当前受到保护|需裁定/ },
  { name:'legacy protected confirmations remain readable', reference:{protected:true}, message:/目标当前受到保护/, absent:/需裁定|当前行动不受任何特殊效果影响/ },
  { name:'legacy unprotected confirmations remain readable', reference:{protected:false}, message:/当前行动不受任何特殊效果影响/, absent:/目标当前受到保护|需裁定/ },
])('shows the protection preview when $name', ({ reference, message, absent }) => {
  open(reference);
  expect(screen.getByText(message)).toBeTruthy();
  expect(screen.queryByText(absent)).toBeNull();
});

it('identifies known protection sources and leaves the acknowledgment unchanged', () => {
  const { action, send } = open({state:'knownProtected', protected:true, reasons:[{sourceSeat:3, roleId:'empath'}]});
  expect(screen.getByText(/目标受到3号 玩家3（共情者）保护/)).toBeTruthy();
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name:'确认行动' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({type:'answer', actionId:action.id, answer:{confirmed:true}});
});
