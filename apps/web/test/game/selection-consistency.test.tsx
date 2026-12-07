// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { DecisionsPanel } from '../../src/features/game/panels/DecisionsPanel';
import type { BeginSelection } from '../../src/features/game/selection/types';
import type { NightAction } from '../../src/features/game/model';
import { hostSnapshot, pairAction, playerSnapshot, room, targetAction } from '../fixtures/snapshots';

afterEach(cleanup);

it.each([['Tinker', '发动能力'], ['Pacifist', '使其免死']])('submits the explicit %s ruling through the existing player-choice payload', (roleId, label) => {
  const original = targetAction(roleId);
  const action: NightAction = { ...original, targetCount: 1, eligiblePlayers: ['s2'], decision: { ...original.decision!, kind: 'storyteller', type: 'choosePlayer', min: 0, max: 1, candidates: [2] } };
  const send = vi.fn(() => true);
  render(<ActionCard action={action} snapshot={hostSnapshot()} host begin={() => {}} send={send} now={0} />);
  expect(screen.queryByRole('button', { name: '选择 1 名玩家' })).toBeNull();
  expect((screen.getByRole('button', { name: '确认行动' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: label }));
  fireEvent.click(screen.getByRole('button', { name: '确认行动' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'submitAction', actionId: action.id, ids: ['s2'] });
});

it('labels the Nightwatchman false identity choice as sending information', () => {
  const original = targetAction('Nightwatchman');
  const action: NightAction = { ...original, targetCount: 1, roleCount: 0, eligiblePlayers: ['s2', 's3'], eligibleRoles: [],
    decision: { ...original.decision!, kind: 'storyteller', type: 'choosePlayer', min: 1, max: 1, roles: [], candidates: [2, 3] } };
  render(<ActionCard action={action} snapshot={hostSnapshot()} host begin={() => {}} send={() => true} now={0} />);
  expect(screen.getByRole('button', { name: '确认发送' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '确认行动' })).toBeNull();
});

it('requires the server night completion boundary before offering dawn for unified cards', () => {
  const completed={...targetAction(),stage:'complete' as const,status:'done' as const,decision:undefined};
  const snapshot=hostSnapshot({unifiedActions:true,round:2,queue:[completed],resolving:false});
  const props={room,snapshot,send:()=>true,begin:()=>{},now:0,confirm:()=>{}};
  const view=render(<DecisionsPanel {...props} />);
  expect(screen.queryByRole('button',{name:'进入白天'})).toBeNull();
  view.rerender(<DecisionsPanel {...props} snapshot={{...snapshot,phaseCompletions:[{phaseKey:'N2',publicationId:'night-done',completedAt:0}]}} />);
  expect(screen.getByRole('button',{name:'进入白天'})).toBeTruthy();
});

it('does not describe a submitted numeric information answer as an empty role choice', () => {
  const action = { ...targetAction('Empath'), decision: { ...targetAction().decision!, type: 'information' as const,
    kind: 'storyteller' as const, information: {type:'information' as const,shape:'number' as const,field:'count' as const,min:0,max:2,editable:true,targets:[],value:{type:'evilNeighborCount',count:1}} } };
  const send = vi.fn(() => true);
  render(<ActionCard action={action} snapshot={hostSnapshot()} host begin={() => {}} send={send} now={0} />);
  fireEvent.click(screen.getByRole('button', { name: '1（真实结果）' }));
  fireEvent.click(screen.getByRole('button', { name: '确认发送' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({type:'answer',actionId:action.id,answer:{type:'evilNeighborCount',count:1}});
  expect(screen.queryByText('已选择不指定角色。')).toBeNull();
});

it('lets an optional empty choice submit from the action panel when no candidates remain', () => {
  const base = targetAction();
  const action: NightAction = { ...base, eligiblePlayers: [], targets: [], decision: {
    ...base.decision!, type: 'choosePlayer', kind: 'storyteller', min: 0, max: 1, candidates: [],
  } };
  const send = vi.fn(() => true);
  render(<ActionCard action={action} snapshot={hostSnapshot()} host begin={() => {}} send={send} now={0} />);
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: '确认行动' });
  expect(send).not.toHaveBeenCalled();
  expect(submit.disabled).toBe(false);
  fireEvent.click(submit);
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'submitAction', actionId: action.id, ids: [] });
});

it.each([
  { type: 'choosePlayer' as const, kind: 'players', label: '选择 1 名玩家', picks: ['s2'], emptyCount: 1 },
  { type: 'chooseRole' as const, kind: 'roles', label: '选择 2 个角色', picks: ['Librarian', 'Imp'], emptyCount: 2 },
  { type: 'bluffs' as const, kind: 'roles', label: '选择 2 个角色', picks: ['Librarian', 'Imp'], emptyCount: 2 },
])('uses circular empty seats and left-panel selection for generic $type', ({ type, kind, label, picks, emptyCount }) => {
  let request: Parameters<BeginSelection>[0] | undefined;
  const send = vi.fn(() => true);
  const action: NightAction = { ...targetAction(), eligiblePlayers: ['s2', 's3'], eligibleRoles: ['Librarian', 'Imp'], decision: {
    ...targetAction().decision!, type, kind: 'storyteller', min: emptyCount, max: emptyCount,
  } };
  render(<ActionCard action={action} snapshot={hostSnapshot()} host begin={value => { request = value; }} send={send} now={0} />);
  const trigger = screen.getByRole('button', { name: label });
  expect(trigger.querySelectorAll('.game-seat--empty')).toHaveLength(emptyCount);
  expect(screen.queryByRole('button', { name: /s2号/ })).toBeNull();
  fireEvent.click(trigger);
  expect(request).toMatchObject({ kind, count: emptyCount, eligible: kind === 'players' ? ['s2', 's3'] : ['Librarian', 'Imp'] });
  act(() => request!.complete(picks));
  expect(trigger.querySelectorAll('.game-seat--empty')).toHaveLength(0);
  expect(screen.getByRole('button', { name: label, description: kind === 'players' ? /2号 玩家2/ : /图书管理员.*小恶魔/ })).toBe(trigger);
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: type === 'bluffs' ? '确认发送' : '确认行动' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'submitAction', actionId: action.id, ...(kind === 'players' ? { ids: picks } : { roleIds: picks }) });
});

it('shows both Fortune Teller slots before any player is chosen', () => {
  render(<ActionCard action={targetAction()} snapshot={playerSnapshot()} host={false} begin={() => {}} send={() => true} now={0} />);
  expect(screen.getByRole('button', { name: '选择 2 名玩家' }).querySelectorAll('.game-seat--empty')).toHaveLength(2);
});

it('clears a revoked draft and requires choosing the new sole candidate before submission', () => {
  const action = { ...targetAction('Poisoner'), targets: ['s1'], targetCount: 1, decision: { ...targetAction().decision!, min: 1, max: 1 } };
  const send = vi.fn(() => true);
  let request!: Parameters<BeginSelection>[0];
  const props = { snapshot: playerSnapshot(), host: false, begin: (value: Parameters<BeginSelection>[0]) => { request = value; }, send, now: 0 };
  const view = render(<ActionCard {...props} action={action} />);
  view.rerender(<ActionCard {...props} action={{ ...action, eligiblePlayers: ['s2'] }} />);
  expect(screen.getByRole('button', { name: '选择一名玩家' }).querySelector('.game-seat--empty')).toBeTruthy();
  expect((screen.getByRole('button', { name: '确认选择' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '选择一名玩家' }));
  expect(request.initialSelected).toEqual([]);
  act(() => request.complete(['s2']));
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '确认选择' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'submitAction', actionId: action.id, ids: ['s2'], roleIds: [] });
});

it('leaves the only compatible role empty until it is explicitly chosen', () => {
  const send = vi.fn(() => true);
  let request!: Parameters<BeginSelection>[0];
  render(<ActionCard action={pairAction()} snapshot={hostSnapshot()} host begin={value => { request = value; }} send={send} now={0} />);
  expect(screen.getByRole('button', { name: '选择 2 名玩家' }).querySelectorAll('.game-seat--empty')).toHaveLength(2);
  expect(screen.getByRole('button', { name: '选择角色' }).querySelector('.game-seat--empty')).toBeTruthy();
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '选择角色' }));
  expect(request.initialSelected).toEqual([]);
  act(() => request.complete(['Librarian']));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'selectInformation', actionId: 'pair-1', key: 'role', id: 'Librarian' });
});

it('routes storyteller death adjudication through living-seat selection before confirmation', () => {
  const snapshot = hostSnapshot(); snapshot.seats[1]!.alive = false;
  let request: Parameters<BeginSelection>[0] | undefined;
  let confirmAction: (() => void) | undefined;
  const send = vi.fn(() => true);
  render(<DecisionsPanel room={room} snapshot={snapshot} send={send} begin={value => { request = value; }} now={0} confirm={(_title, _body, action) => { confirmAction = action; }} />);
  fireEvent.click(screen.getByText('说书人裁定死亡'));
  const trigger = screen.getByRole('button', { name: '选择裁定死亡的玩家' });
  expect(trigger.querySelector('.game-seat--empty')).toBeTruthy();
  fireEvent.click(trigger);
  expect(request).toMatchObject({ kind: 'players', count: 1, eligible: ['s1', 's3', 's4', 's5', 's6', 's7'] });
  act(() => request!.complete(['s3']));
  expect(send).not.toHaveBeenCalled();
  expect(confirmAction).toBeUndefined();
  fireEvent.click(screen.getByRole('button', { name: '裁定死亡' }));
  confirmAction!();
  expect(send).toHaveBeenCalledWith({ type: 'storytellerKill', id: 's3' });
});
