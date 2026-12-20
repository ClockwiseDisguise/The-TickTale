// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ActionCard } from '../../src/features/game/night/ActionCard';
import { MyRolePanel } from '../../src/features/game/panels/MyRolePanel';
import { roleActionPrompt, roleWaitingText } from '../../src/features/game/actions/rolePresentation';
import type { NightAction } from '../../src/features/game/model';
import type { BeginSelection } from '../../src/features/game/selection/types';
import { hostSnapshot, playerSnapshot, room, targetAction } from '../fixtures/snapshots';

afterEach(cleanup);
it('典狱长可从一到三人按序选择，召唤师按剧本显示提前召唤的角色', () => {
  const action = targetAction('Dianyuzhang');
  action.eligiblePlayers = ['s2','s3','s4'];
  action.decision = { ...action.decision!, roleId: 'dianyuzhang', candidates: [2,3,4], min: 1, max: 3 };
  const send = vi.fn(() => true);
  const begin: BeginSelection = request => request.complete(['s4','s2','s3']);
  render(<ActionCard action={action} snapshot={playerSnapshot()} begin={begin} send={send} host={false} now={0} />);
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: '确认选择' });
  expect(submit.disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', {name:/可选 1–3 名玩家/}));
  fireEvent.click(submit);
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'submitAction', actionId: action.id, ids: ['s4','s2','s3'] });
  expect(roleActionPrompt(roleQuestion('Summoner', 'Dianyuzhang', true))).toContain('典狱长');
});


it('edits separate seat and role pairs in place with one submission, respecting the seat-specific pool', () => {
  const action = targetAction('Kazali');
  action.choiceOperation = 'assign';
  action.eligiblePlayers = ['s2', 's3', 's4'];
  action.eligibleRoles = ['Marionette', 'Witch'];
  action.decision = { ...action.decision!, roleId: 'kazali', choiceOperation: 'assign', candidates: [2, 3, 4],
    roles: ['marionette', 'witch'], roleAssignments: [
      { seat: 2, roles: ['marionette', 'witch'] }, { seat: 3, roles: ['witch'] }, { seat: 4, roles: ['witch'] },
    ] };
  let picker!: Parameters<BeginSelection>[0];
  const send = vi.fn(() => true);
  const view = render(<ActionCard action={action} snapshot={playerSnapshot()} begin={value => { picker = value; }} send={send} host={false} now={0} />);
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: '确认选择' });
  const open = (label: string) => fireEvent.click(screen.getByRole('button', { name: label }));
  const choose = (id: string) => act(() => picker.complete([id]));
  open('第 1 组玩家');
  expect(picker.count).toBe(1);
  choose('s3');
  open('第 1 组角色');
  expect(picker.eligible).toEqual(['Witch']);
  choose('Witch');
  open('第 2 组角色');
  expect(picker.eligible).toEqual(['Marionette']);
  choose('Marionette');
  expect(submit.disabled).toBe(true);
  open('第 2 组玩家');
  expect(picker.eligible).toEqual(['s2']);
  choose('s2');
  open('第 1 组玩家');
  expect(picker.eligible).not.toContain('s2');
  choose('s4');
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(submit);
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'submitAction', actionId: action.id,
    ids: ['s4', 's2'], roleIds: ['Witch', 'Marionette'] });
  expect(view.container.querySelectorAll('.action-shell__choice .selection-choice')).toHaveLength(0);
});

it('keeps the player and role side by side for a paired choice and submits them together', () => {
  const action = targetAction('Gambler');
  action.decision = { ...action.decision!, roleId: 'gambler', min: 1, max: 1, roles: ['imp'], prompt: '请选择玩家和角色。' };
  action.targetCount = 1;
  action.eligibleRoles = ['Imp'];
  let picker!: Parameters<BeginSelection>[0];
  const send = vi.fn(() => true);
  const view = render(<ActionCard action={action} snapshot={playerSnapshot()} begin={value => { picker = value; }} send={send} host={false} now={0} />);
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: '确认选择' });
  fireEvent.click(screen.getByText('请选择 1 个角色'));
  act(() => picker.complete(['Imp']));
  expect(submit.disabled).toBe(true);
  fireEvent.click(screen.getByText('请选择 1 名玩家'));
  act(() => picker.complete(['s2']));
  expect(view.container.querySelector('.selection-choice__hint')).toBeNull();
  fireEvent.click(submit);
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'submitAction', actionId: action.id, ids: ['s2'], roleIds: ['Imp'] });
  expect(view.container.querySelectorAll('.action-shell__choice .information-token')).toHaveLength(2);
});

it('fills the remaining seat and swaps a fixed assignment without another prompt', () => {
  const action = targetAction('Engineer');
  action.eligiblePlayers = ['s2','s3','s4'];
  action.decision = { ...action.decision!, kind: 'storyteller', candidates:[2,3,4],
    fixedRoles: ['witch','poisoner','assassin'], min: 2, max: 2 };
  let picker!: Parameters<BeginSelection>[0];
  const send = vi.fn(() => true);
  render(<ActionCard action={action} snapshot={hostSnapshot()} begin={value => { picker = value; }} send={send} host now={0} />);
  const assign = (index: number, id: string) => {
    fireEvent.click(screen.getByRole('button', { name: `第 ${index} 组玩家` }));
    act(() => picker.complete([id]));
  };
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: '确认行动' });
  assign(3, 's2');
  expect(submit.disabled).toBe(true);
  assign(1, 's4');
  expect(submit.disabled).toBe(false);
  assign(2, 's2');
  fireEvent.click(submit);
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'submitAction', actionId: action.id, ids: ['s4','s2'] });
});

it('keeps the Engineer plan editable and submits only the active team', () => {
  const action = roleQuestion('Engineer', 'Imp', true);
  action.eligibleRoles = ['Imp', 'Witch', 'Poisoner'];
  action.decision = { ...action.decision!, roles: ['imp', 'witch', 'poisoner'],
    roleSets: [{ roles: ['imp'], count: 1 }, { roles: ['witch', 'poisoner'], count: 2 }] };
  let picker!: Parameters<BeginSelection>[0];
  const send = vi.fn(() => true);
  render(<ActionCard action={action} snapshot={playerSnapshot()} begin={value => { picker = value; }} send={send} host={false} now={0} />);
  const open = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  open('选择角色');
  act(() => picker.complete(['Witch']));
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '确认选择' }).disabled).toBe(true);
  open('第 2 个角色');
  expect(picker.eligible).toEqual(['Poisoner']);
  act(() => picker.complete(['Poisoner']));
  open('选择角色');
  act(() => picker.complete(['Imp']));
  expect(screen.queryByRole('button', { name: '第 2 个角色' })).toBeNull();
  open('确认选择');
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'submitAction', actionId: action.id, roleIds: ['Imp'] });
});

it('copies a bluff group by request and keeps the original independent', () => {
  const action = targetAction('Snitch');
  action.eligibleRoles = ['Chef', 'Monk', 'Soldier', 'Empath'];
  action.decision = { ...action.decision!, type: 'bluffs', kind: 'storyteller', roleId: 'snitch', min: 3, max: 3,
    roles: ['chef','monk','soldier','empath'], bluffRecipients: [2,3] };
  let picker!: Parameters<BeginSelection>[0];
  const send = vi.fn(() => true);
  const view = render(<ActionCard action={action} snapshot={hostSnapshot()} begin={value => { picker = value; }} send={send} host now={0} />);
  const open = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const submit = view.container.querySelector<HTMLButtonElement>('[data-selection-submit]')!;
  open('为2号选择伪装角色');
  act(() => picker.complete(['Chef','Monk','Soldier']));
  expect(submit.disabled).toBe(true);
  open('沿用上一组');
  open('为2号选择伪装角色');
  act(() => picker.complete(['Chef','Monk','Empath']));
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(submit);
  expect(send).toHaveBeenCalledExactlyOnceWith({ type:'submitAction', actionId:action.id,
    roleIds:['Chef','Monk','Empath','Chef','Monk','Soldier'] });
});

function roleQuestion(roleId: string, candidate: string, optional: boolean, prompt = ''): NightAction {
  const base = targetAction(roleId);
  return { ...base, targetCount: 0, roleCount: 1, eligiblePlayers: [], eligibleRoles: [candidate],
    decision: { ...base.decision!, roleId: roleId.toLowerCase(), type: 'chooseRole', prompt,
      candidates: [], roles: [candidate.toLowerCase()], min: optional ? 0 : 1, max: 1, allowNone: optional } };
}

it.each([
  ['保持清醒', { ids: [] }], ['醉至黄昏', { ids: ['s1'] }],
  ['提前召唤', { roleIds: ['Pukka'] }], ['等到明晚', { roleIds: [] }],
] as const)('requires an explicit %s choice and submits only the corresponding permitted value', (_label, payload) => {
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
  const answer = ('ids' in payload ? payload.ids.length : payload.roleIds.length) ? '是' : '否';
  fireEvent.click(screen.getByRole('button', { name: answer }));
  expect(begin).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(submit);
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'submitAction', actionId: action.id, ...payload });
  expect(view.container.querySelector('.action-shell__choice .round-option')?.textContent).toBe(answer);
  if ('ids' in payload) {
    const receipt: NightAction = { ...action, stage: 'complete', status: 'done', cardStage: 'accepted', decision: undefined,
      targets: [...payload.ids], content: { type: 'selection', seats: payload.ids.length ? [1] : [], roles: [] } };
    const snapshot = playerSnapshot({ myRole: { roleId: action.roleId, faction: 'evil' }, myAction: receipt });
    view.rerender(<MyRolePanel room={{ ...room, viewer: 'player' }} snapshot={snapshot} begin={begin} send={send} now={0} />);
    expect(screen.getByRole('tabpanel').querySelector('.action-shell__choice .round-option')?.textContent).toBe(answer);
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
  expect(screen.getByText('你今晚保留了能力。').closest('.action-shell__waiting')).toBeTruthy();
  expect(view.container.querySelector('.action-shell__orb, .round-option')).toBeNull();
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
  ['Summoner', 2, '请选择一名玩家成为典狱长。', '典狱长', '普卡'],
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
