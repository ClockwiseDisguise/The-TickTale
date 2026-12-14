// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { composePlayerTimeline } from '../../src/features/game/actions/playerTimeline';
import type { NightAction } from '../../src/features/game/model';
import { playerSnapshot, targetAction } from '../fixtures/snapshots';

afterEach(cleanup);

function roleQuestion(context: string, grantedByOther = false): NightAction {
  const base = targetAction(grantedByOther ? 'Imp' : 'Summoner');
  const role = grantedByOther ? 'Poisoner' : 'Imp';
  return { ...base, actionId: 'change', id: 'role', phaseKey: 'N3', choiceContext: context,
    choiceIndex: grantedByOther ? 2 : 1, choiceTotal: grantedByOther ? 2 : 1,
    ...(grantedByOther ? { grantedByOther: true } : {}), eligiblePlayers: [], eligibleRoles: [role], targetCount: 0, roleCount: 1,
    decision: { ...base.decision!, type: 'chooseRole', candidates: [], roles: [role.toLowerCase()], min: 1, max: 1,
      prompt: grantedByOther ? '请选择自己要变成的爪牙角色。' : '请选择要召唤的恶魔角色。', allowNone: false } };
}

it('keeps a role-only Summoner choice separate from a seat receipt on the same action', () => {
  const action = roleQuestion('任意展示文案');
  const timeline = composePlayerTimeline([
    { id: 'seat', phaseKey: 'N3', action: { ...action, id: 'seat', choiceContext: undefined,
      targets: ['s3'], status: 'done', stage: 'complete', decision: undefined } },
    { id: 'role', phaseKey: 'N3', action },
  ]);
  expect(timeline.find(item => item.id === 'role')?.action?.targets).toEqual([]);
  render(<ActionCard action={action} snapshot={playerSnapshot({round:3})} begin={() => {}} send={() => true} host={false} now={0}/>);
  expect(screen.getByRole('button', {name:'选择 1 个角色'})).toBeTruthy();
  expect(screen.queryByRole('region', {name:'已选玩家'})).toBeNull();
});

it('asks the new Lil Monsta keeper only for their own Minion role', () => {
  const action = roleQuestion('任意展示文案', true);
  const view = render(<ActionCard action={action} snapshot={playerSnapshot()} begin={() => {}} send={() => true} host={false} now={0}/>);
  expect(view.container.textContent).toContain('请选择自己要变成的爪牙角色');
  expect(view.container.textContent).not.toMatch(/帽匠|保留原角色|选择要召唤/);
});

it('a private caretaker prompt never renders drafts from other seats or accepts a stale option', () => {
  const base = targetAction('Lilmonsta');
  const action: NightAction = { ...base, eligiblePlayers: [], targetCount: 0,
    decision: { ...base.decision!, type:'chooseOption', prompt:'今晚你愿意照看小怪宝吗？', candidates: [], min:0, max:0,
      options:[{id:'yes',label:'照看'},{id:'no',label:'不照看'}],
      group:{id:'single',mode:'sequential',visibility:'sealed',startedAt:1,ownDraft:'invalid',drafts:[{seat:3,value:'yes'}]} } };
  const send = vi.fn(() => true);
  render(<ActionCard action={action} snapshot={playerSnapshot()} begin={() => {}} send={send} host={false} now={0}/>);
  expect(screen.queryByLabelText('当前群体选择状态')).toBeNull();
  const submit = screen.getByRole<HTMLButtonElement>('button',{name:'确认选择'});
  expect(submit.disabled).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:'照看'}));
  fireEvent.click(submit);
  expect(send).toHaveBeenCalledExactlyOnceWith({type:'answer',actionId:action.id,answer:'yes'});
});
