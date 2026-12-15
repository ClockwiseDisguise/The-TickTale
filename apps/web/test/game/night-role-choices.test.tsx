// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { MyRolePanel } from '../../src/features/game/panels/MyRolePanel';
import { roleActionPrompt, roleWaitingText } from '../../src/features/game/actions/rolePresentation';
import type { NightAction } from '../../src/features/game/model';
import type { BeginSelection } from '../../src/features/game/selection/types';
import { hostSnapshot, playerSnapshot, room, targetAction } from '../fixtures/snapshots';

afterEach(cleanup);

function roleQuestion(roleId: string, candidate: string, optional: boolean, prompt = ''): NightAction {
  const base = targetAction(roleId);
  return { ...base, targetCount: 0, roleCount: 1, eligiblePlayers: [], eligibleRoles: [candidate],
    decision: { ...base.decision!, roleId: roleId.toLowerCase(), type: 'chooseRole', prompt,
      candidates: [], roles: [candidate.toLowerCase()], min: optional ? 0 : 1, max: 1, allowNone: optional } };
}

it.each([
  ['保持清醒', { ids: [] }], ['醉至黄昏', { ids: ['s1'] }],
  ['提前召唤', { roleIds: ['Pukka'] }], ['等到明晚', { roleIds: [] }],
] as const)('requires an explicit %s choice and submits only the corresponding permitted value', (label, payload) => {
  const base = targetAction('Organgrinder');
  const action: NightAction = 'ids' in payload
    ? { ...base, eligiblePlayers: ['s1'], targetCount: 1,
      decision: { ...base.decision!, roleId: 'organgrinder', min: 0, max: 1, candidates: [1] } }
    : { ...roleQuestion('Summoner', 'Pukka', true), round: 2 };
  const send = vi.fn(() => true);
  const begin = vi.fn();
  const view = render(<ActionCard action={action} snapshot={playerSnapshot({ round: 2 })} begin={begin} send={send} host={false} now={0} />);
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: '确认选择' });
  expect(submit.disabled).toBe(true);
  expect(screen.queryByRole('button', { name: /名玩家|个角色/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: ('ids' in payload ? payload.ids.length : payload.roleIds.length) ? '是' : '否' }));
  expect(begin).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(submit);
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'submitAction', actionId: action.id, ...payload });
  expect(view.container.querySelector('.action-shell__choice')?.textContent).toBe(label);
  if ('ids' in payload) {
    const receipt: NightAction = { ...action, stage: 'complete', status: 'done', cardStage: 'accepted', decision: undefined,
      targets: [...payload.ids], content: { type: 'selection', seats: payload.ids.length ? [1] : [], roles: [] } };
    const snapshot = playerSnapshot({ myRole: { roleId: action.roleId, faction: 'evil' }, myAction: receipt });
    view.rerender(<MyRolePanel room={{ ...room, viewer: 'player' }} snapshot={snapshot} begin={begin} send={send} now={0} />);
    expect(screen.getByRole('tabpanel').querySelector('.action-shell__choice')?.textContent).toBe(label);
  }
});

it('keeps the target on the third-night Summoner card even when Pukka is the only allowed role', () => {
  const chosen: NightAction = { ...targetAction('Summoner'), id: 'target', actionId: 'summon', decision: undefined,
    stage: 'complete', status: 'done', phaseKey: 'N3', targets: ['s3'] };
  const step: NightAction = { ...roleQuestion('Summoner', 'Pukka', false), actionId: 'summon', phaseKey: 'N3' };
  const snapshot = playerSnapshot({ round: 3, actionHistory: [chosen], myAction: step });
  render(<MyRolePanel room={{ ...room, viewer: 'player' }} snapshot={snapshot} begin={() => {}} send={() => true} now={0} />);
  expect(screen.getByRole('region', { name: '已选玩家' }).textContent).toContain('玩家3');
  expect(screen.queryByRole('button', { name: '等到明晚' })).toBeNull();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '确认选择' }).disabled).toBe(true);
});

it('keeps Kazali actionable before the deal, in pick order, with the assigned seat in both prompts', () => {
  const base = targetAction('Kazali');
  const action = { ...base, decision: { ...base.decision!, roleId: 'kazali', prompt: '卡扎力：选择将成为爪牙的玩家' } };
  const send = vi.fn(() => true);
  const begin = vi.fn<BeginSelection>(request => request.complete(request.kind === 'players' ? ['s3', 's2'] : ['Poisoner']));
  const snapshot = playerSnapshot({ phase: 'setup', myRole: undefined, myAction: action });
  const props = { room: { ...room, viewer: 'player' as const }, begin, send, now: 0 };
  const view = render(<MyRolePanel {...props} snapshot={snapshot} />);
  expect(view.container.textContent).toContain('请选择 2 名将成为爪牙的玩家');
  fireEvent.click(screen.getByRole('button', { name: '选择 2 名玩家' }));
  fireEvent.click(screen.getByRole('button', { name: '确认选择' }));
  expect(send).toHaveBeenCalledWith({ type: 'submitAction', actionId: action.id, ids: ['s3', 's2'] });
  const prompt = '你想让3号成为哪位爪牙？';
  const next = { ...roleQuestion('Kazali', 'Poisoner', false, `卡扎力：${prompt}`), id: 'assign-3' };
  view.rerender(<MyRolePanel {...props} snapshot={{ ...snapshot, myAction: next }} />);
  expect(view.container.textContent).toContain(prompt);
  fireEvent.click(screen.getByRole('button', { name: '选择 1 个角色' }));
  expect(begin.mock.calls.at(-1)?.[0].title).toBe(prompt);
  fireEvent.click(screen.getByRole('button', { name: '确认选择' }));
  expect(send).toHaveBeenLastCalledWith({ type: 'submitAction', actionId: next.id, roleIds: ['Poisoner'] });
  view.rerender(<MyRolePanel {...props} snapshot={{ ...snapshot, myAction: { ...next, actorId: 's2' } }} />);
  expect(view.container.textContent).not.toContain(prompt);
});

it('allows the Engineer to keep the ability only before the first selection', () => {
  const first = roleQuestion('Engineer', 'Poisoner', true);
  const props = { snapshot: playerSnapshot(), begin: vi.fn(), send: vi.fn(() => true), host: false, now: 0 };
  const view = render(<ActionCard {...props} action={first} />);
  fireEvent.click(screen.getByRole('button', { name: '本次不使用' }));
  expect(props.send).toHaveBeenCalledExactlyOnceWith({ type: 'submitAction', actionId: first.id, roleIds: [] });
  const required = { ...roleQuestion('Engineer', 'Poisoner', false), id: 'another' };
  view.rerender(<ActionCard {...props} action={required} />);
  expect(view.container.textContent).toContain('不同的爪牙');
  expect(view.container.textContent).not.toMatch(/保留|跳过|不使用/);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '确认选择' }).disabled).toBe(true);
});

it.each([
  ['Lleech', 1, '选择宿主，他持续中毒', '宿主', '杀害'],
  ['Lleech', 3, '选择宿主，他持续中毒', '宿主', '杀害'],
  ['Lleech', 3, '选择一名玩家，他死亡', '杀害', '宿主'],
  ['Kazali', 2, '选择一名玩家，他死亡', '杀害', '爪牙'],
  ['Summoner', 2, '选择将成为邪恶恶魔的玩家', '普卡', '第 3 夜'],
  ['Summoner', 3, '选择将成为邪恶恶魔的玩家', '恶魔', '普卡'],
] as const)('uses the current %s step on night %i for both the player and the waiting storyteller', (role, round, prompt, expected, wrong) => {
  const base = targetAction(role, false);
  const action = { ...base, round, targetCount: 1, decision: { ...base.decision!, roleId: role.toLowerCase(), prompt, min: 1, max: 1 } };
  for (const text of [roleActionPrompt(action), roleWaitingText(action, 'storyteller', '1号')]) {
    expect(text).toContain(expected);
    expect(text).not.toContain(wrong);
  }
});

it('keeps special bluff eligibility and the concealed source on the storyteller side', () => {
  const base = targetAction('__bluffs');
  const action = { ...base, decision: { ...base.decision!, kind: 'storyteller' as const, type: 'bluffs' as const,
    roleId: 'lunatic', min: 3, max: 3, prompt: '疯子首夜：选择三个善良角色作为假伪装，允许在场角色' } };
  const view = render(<ActionCard action={action} snapshot={hostSnapshot()} begin={() => {}} send={() => true} host now={0} />);
  expect(view.container.textContent).toContain('可以选择在场角色');
  expect(view.container.textContent).not.toMatch(/向恶魔发放|不在场/);
  expect(roleActionPrompt(action, 'player')).not.toMatch(/疯子|在场|伪装/);
});
