// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { mockDialogMethods } from '../fixtures/dialog';
import type { NightAction } from '../../src/features/game/model';
import { composeStorytellerTimeline, storytellerTimelineGroups } from '../../src/features/game/actions/storytellerTimeline';
import { projectStorytellerQueue } from '../../src/features/game/adapter/projectStorytellerQueue';
import { DecisionsPanel } from '../../src/features/game/panels/DecisionsPanel';
import { hostSnapshot, networkSnapshot, room, targetAction } from '../fixtures/snapshots';
import { LiveProvider } from '../../src/features/single-player/live-storytelling/context';
import { SimulationSession } from '../../src/features/single-player/session';
import { confirmationPresentation } from '../../src/features/game/actions/actionReferenceCopy';
import { roleReadOnlyPrompt } from '../../src/features/game/actions/rolePresentation';
import { officialCharacters } from '@ticktale/characters';
import { journalRoleId } from '../../src/features/game/journal/journalRendering';
import { composePlayerTimeline } from '../../src/features/game/actions/playerTimeline';
import { ActionCard } from '../../src/features/game/night/ActionCard';

afterEach(cleanup);

it('keeps a death decision and its delivery beside the attack without promoting a passive notice', () => {
  const actions = [{ id: 'attack', night: 1, actorSeat: 1, roleId: 'Imp', state: 'running' as const, targets: [], roleTargets: [] }];
  const parent = { groupId: 'attack', round: 1, actorId: '1', roleId: 'Imp', actionId: 'kill' };
  const child = { ...parent, actorId: '2', roleId: 'Sage', parentActionId: 'kill', actionId: 'learn' };
  const passive = { ...child, decisionKind: undefined, decisionType: undefined };
  const queued = projectStorytellerQueue({ actions }, [
    chosen('kill', 0, parent), chosen('notice', 0, { ...passive, actionId: 'notice' }),
    chosen('ask', 0, { ...child, decisionKind: 'storyteller' }), chosen('sent', 1, passive),
  ], 1, id => id ?? '');
  expect(queued.map(card => [card.id, card.groupId])).toEqual([
    ['kill', 'attack'], ['notice', 'attack'], ['ask', 'learn'], ['sent', 'learn'],
  ]);
  expect(queued[2]?.parentActionId).toBe('kill');
});

it('replaces consecutive previews with the live delayed step, preserving both attacks and another owner', () => {
  const slot = { night: 3, actorSeat: 8, roleId: 'Shabaloth', targets: [], roleTargets: [] };
  const actions = [
    { ...slot, id: 'yesterday', night: 2, state: 'completed' as const },
    { ...slot, id: 'revive', state: 'running' as const },
    { ...slot, id: 'attacks', state: 'queued' as const },
    { ...slot, id: 'other', actorSeat: 9, state: 'queued' as const },
  ];
  const common = { phaseKey: 'N3' as const, round: 3, actorId: '8', roleId: 'Shabaloth' };
  const delayed = chosen('choice', 0, { ...common, actionId: 'regurgitate', groupId: 'yesterday',
    parentActionId: 'previous-kill', status: 'active', decision: targetAction('Shabaloth').decision });
  const project = (cards: NightAction[]) => projectStorytellerQueue({ actions }, cards, 3, id => id ?? '');
  expect(project([delayed]).map(c => [c.id, c.groupId])).toEqual([['choice', 'revive'], ['other', 'other']]);
  const attacks = [1, 2].map(i => chosen('hit' + i, i, { ...common, groupId: 'attacks', actionId: 'kill', choiceIndex: i }));
  const queue = projectStorytellerQueue({ actions: actions.map(a => a.id === 'revive' ? { ...a, state: 'completed' as const }
    : a.id === 'attacks' ? { ...a, state: 'running' as const } : a) },
    [{ ...delayed, decision: undefined, status: 'done' }, ...attacks], 3, id => id ?? '');
  expect(queue.map(c => [c.id, c.groupId])).toEqual([['choice', 'revive'], ['hit1', 'revive'], ['hit2', 'revive'], ['other', 'other']]);
  expect(queue[0]?.parentActionId).toBe('previous-kill');
});

it('shows one forecast per owner and role but keeps a later independent decision', () => {
  const slot = { night: 1, actorSeat: 2, roleId: 'King', targets: [], roleTargets: [], state: 'queued' as const };
  const actions = [{ ...slot, id: 'announce' }, { ...slot, id: 'other', roleId: 'Chef', actorSeat: 4 },
    { ...slot, id: 'learn' }, { ...slot, id: 'other-king', actorSeat: 5 }];
  const project = (cards: NightAction[]) => projectStorytellerQueue({ actions }, cards, 1, id => id ?? '');
  expect(project([]).map(c => c.id)).toEqual(['announce', 'other', 'other-king']);
  const pending = { ...targetAction('King'), actorId: '2', round: 1, groupId: 'learn' };
  expect(project([pending]).find(c => c.groupId === 'learn')?.decision).toBe(pending.decision);
});

it('carries only the open dusk decision into the next night', () => {
  const pending: NightAction = { ...targetAction('Mayor'), phaseKey: 'D3', round: 3 };
  const history = { ...pending, id: 'past', decision: undefined, status: 'done' as const };
  const queue = projectStorytellerQueue({ actions: [] }, [history, pending], 4, id => id ?? '');
  expect(queue.map(card => card.id)).toEqual([pending.id]);
  expect(queue[0]!.phaseKey).toBe('D3');
});

it('keeps an unanswered group member actionable and folds only finished replies into their parent', () => {
  const attack = chosen('attack', 1, { roleId: 'Alhadikhia', targets: ['s3', 's2', 's4'] });
  const reply = chosen('reply', 2, { actorId: 's3', roleId: 'Alhadikhia', decisionType: 'chooseOption', choiceContext: '生死选择',
    content: { type:'statement', text:'选择生' }, targets: [] });
  const waiting = chosen('next', 3, { actorId:'s2', roleId: 'Alhadikhia', decisionType:'chooseOption', choiceContext:'生死选择',
    targets: [], cardStage:'waitingPlayer', status:'active', stage:'choose' });
  const timeline = composeStorytellerTimeline([attack, reply, waiting], hostSnapshot().seats);
  expect(timeline.map(item => item.sourceIds)).toEqual([['attack', 'reply'], ['next']]);
  expect(timeline[0]!.action.outcomes).toContain('3号选择生');
  expect(timeline[0]!.action.effects ?? []).toEqual([]);
  expect(timeline[1]!.action).toBe(waiting);
});

it('groups finished parallel replies only inside one response window and preserves pending commands', () => {
  const answer = (id: string, n: number, window?: string) => chosen(id, n, { actorId: 's' + n, roleId: 'Psychopath',
    parallelChoiceId: window, decisionType: 'chooseOption', choiceContext: '猜拳', content: { type: 'statement', text: n === 1 ? '石头' : '剪刀' } });
  const first = answer('a', 1, 'pair');
  const second = answer('b', 2, 'pair');
  const active = { ...second, stage: 'choose' as const, status: 'active' as const, decision: targetAction().decision };
  expect(composeStorytellerTimeline([first, active], seats).map(x => x.action.id)).toEqual(['a', 'b']);
  const timeout = { ...second, status: 'skipped' as const, cardStage: 'skipped' as const, content: { type: 'status' as const, key: 'history.skipped' as const } };
  const ended = composeStorytellerTimeline([first, timeout], seats);
  expect(ended).toHaveLength(1);
  expect(ended[0]!.action.parallelChoices?.map(row => row.text)).toEqual(['石头', '未作答']);
  const result = composeStorytellerTimeline([first, second, answer('c', 3, 'other'), answer('d', 4), answer('e', 5)], seats);
  expect(result.map(x => x.sourceIds)).toEqual([['a', 'b'], ['c'], ['d'], ['e']]);
  render(<ActionCard action={result[0]!.action} host snapshot={hostSnapshot()} send={() => true} begin={() => {}} now={0} />);
  const rows = within(screen.getByLabelText('选择明细')).getAllByRole('listitem');
  expect(rows.map(row => row.textContent)).toEqual([expect.stringMatching(/1号.*石头/), expect.stringMatching(/2号.*剪刀/)]);
});

it('retains the trigger but removes completed nomination review, usage accounting and bare execution', () => {
  const status = {type:'status' as const, key:'history.settled' as const};
  const items = composeStorytellerTimeline([
    chosen('accept', 1, {cardReference:{action:'accept-nomination'}, decisionType:'confirmation'}),
    chosen('use', 2, {content:status, decisionType:undefined, relatedEvents:[{type:'rule.applied',rule:'abilityConsumed'}]}),
    chosen('trigger', 3, {decisionType:'confirmation', cardReference:{action:'virgin-execution'}}),
    chosen('death', 4, {roleId:'', content:status, decisionType:undefined, cardActualResult:{type:'death.resolved', seat:2, outcome:'killed', tags:['execution']}}),
  ]);
  expect(items.map(i => i.id)).toEqual(['trigger']);
});

function chosen(id = 'choice', stepIndex = 1, patch: Partial<NightAction> = {}): NightAction {
  const { decision: _, ...base } = targetAction();
  return { ...base, id, actionId: 'divination', groupId: 'night-role', phaseKey: 'N1', stepIndex,
    cardFamily: 'target', decisionKind: 'choose', decisionType: 'choosePlayer',
    stage: 'complete', status: 'done', canAnswer: false, cardStage: 'accepted', targets: ['s2', 's3'], ...patch };
}
it('folds an explicit negative answer into the confirmation even when its subject is the actor', () => {
  const choice = chosen('choice', 0, { roleId: 'Organgrinder', targets: [], content: { type: 'selection', seats: [], roles: [] } });
  const confirmation = chosen('confirm', 1, { roleId: 'Organgrinder', targets: [], decisionKind: 'storyteller',
    decisionType: 'confirmation', cardReference: { action: 'selfDrunk', targets: [1], drunk: false } });
  const timeline = composeStorytellerTimeline([choice, confirmation], hostSnapshot().seats);
  expect(timeline.map(row => row.sourceIds)).toEqual([['choice', 'confirm']]);
  expect(confirmationPresentation(timeline[0]!.action).optionLabel).toBe('否');
});

const message = { type: 'demonAmongTwo' as const, players: [{ seat: 2 }, { seat: 3 }] as [{ seat: number }, { seat: number }], yes: false };
function editor(patch: Partial<NightAction> = {}): NightAction {
  return chosen('information-question', 4, { cardFamily: 'value', decisionKind: 'storyteller', decisionType: 'information',
    stage: 'decision', status: 'active', canAnswer: true, cardStage: 'editing', targets: [],
    effects: ['保留本次登记依据。'],
    decision: { ...targetAction().decision!, id: 'info-decision', kind: 'storyteller', ownerSeat: undefined,
      type: 'information', information: { type: 'information', shape: 'boolean', field: 'yes', editable: false, targets: [2, 3], value: message } }, ...patch });
}
function receipt(id = 'delivered', stepIndex = 6, patch: Partial<NightAction> = {}): NightAction {
  return chosen(id, stepIndex, { cardFamily: 'result', decisionKind: undefined, decisionType: undefined,
    cardStage: 'delivered', targets: [], content: { type: 'information', message },
    information: { id, actionId: 'divination', channel: 'ability', sourceRoleId: 'Fortuneteller', phaseKey: 'N1', round: 1,
      messageType: 'demonAmongTwo', playerIds: ['s2', 's3'], value: false, text: '本次结果' }, ...patch });
}
it('线下回看自动确认的投毒时，可以回退到原来的选人步骤', async () => {
  mockDialogMethods();
  const poison = { roleId: 'Poisoner', actorId: 's6', actionId: 'poison', cardStage: 'settled' as const };
  const snapshot = hostSnapshot({ queue: [
    chosen('choose', 1, { ...poison, targets: ['s2'] }),
    chosen('confirm', 2, { ...poison, targets: [], decisionKind: 'storyteller', decisionType: 'confirmation',
      cardFamily: 'review', cardReference: { action: 'poison', targets: [2] } }),
    editor({ groupId: 'next-role' }),
  ] });
  const phase = '第 1 夜';
  const state = { id: 'live', mode: 'live-storytelling' as const, hostId: 'host', actors: [], clockNow: 0,
    tasks: [], snapshot: networkSnapshot(),
    liveSave: { id: 'save', name: '本局', version: 9, phase, finished: false, scriptName: null, createdAt: 1, updatedAt: 10, seatCount: 7 },
    liveUndo: [
      { step: 3, phase, actionId: 'poison', stepIndex: 1, label: '6 号 投毒者 · 选择玩家', detail: '2 号' },
      { step: 4, phase, actionId: 'divination', stepIndex: 1, label: '占卜师选人' },
    ],
  };
  const transport = vi.fn(async () => ({ state: { ...state, liveUndo: [], liveSave: { ...state.liveSave, version: 10 } } }));
  const session = new SimulationSession(state, transport);
  render(<LiveProvider session={session} state={state}>
    <DecisionsPanel snapshot={snapshot} room={room} send={() => true} begin={() => {}} now={0} confirm={() => {}} />
  </LiveProvider>);
  expect(screen.queryByRole('button', { name: '回退至此' })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '投毒者' }));
  fireEvent.click(screen.getByRole('button', { name: '回退至此' }));
  expect(screen.getByLabelText('将撤销的操作').textContent).toMatch(/投毒者.*2 号.*占卜师/);
  fireEvent.click(screen.getByRole('button', { name: '撤销这 2 步' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(transport).toHaveBeenCalledExactlyOnceWith('live', { type: 'undo', step: 3, expectedVersion: 9 });
});

it('stops live follow on each delivery across roles and never submits a decision when paging', () => {
  const state = { id: 'live', mode: 'live-storytelling' as const, hostId: 'host', actors: [], clockNow: 0, tasks: [], snapshot: networkSnapshot() };
  const transport = vi.fn(async () => ({ state }));
  const session = new SimulationSession(state, transport);
  const props = { room, send: vi.fn(() => true), begin: vi.fn(), now: 0, confirm: vi.fn() };
  const panel = (queue: NightAction[]) => <DecisionsPanel {...props} snapshot={hostSnapshot({ queue })} />;
  const live = (queue: NightAction[]) => <LiveProvider session={session} state={state}>{panel(queue)}</LiveProvider>;
  const first = receipt('first', 1, { cardRecipientId: 's1' });
  const repeat = receipt('repeat', 2, { cardRecipientId: 's1' });
  const second = receipt('second', 2, { cardRecipientId: 's2', groupId: 'second-role', roleId: 'Gambler' });
  const active = chosen('active', 3, { groupId: 'third-role', roleId: 'Monk', status: 'active' });
  const button = (name: string) => screen.getByRole('button', { name });
  const view = render(live([editor()]));
  view.rerender(live([first, repeat, second, active]));
  expect(screen.getByRole('tabpanel').textContent).toContain('请告知');
  const footer = button('点击给 1 号看').closest('footer')!;
  expect(within(footer).getAllByRole('button').map(button => button.getAttribute('aria-label') ?? button.textContent))
    .toEqual(['点击给 1 号看', '下一步']);
  expect(screen.queryByRole('button', { name: /停止自动|恢复自动/ })).toBeNull();
  const back = () => screen.getByRole('button', { name: /回到当前行动/ }) as HTMLButtonElement;
  expect(back().disabled).toBe(true);
  expect(screen.getByText('1 / 2')).toBeTruthy();
  view.rerender(live([{ ...first }, repeat, { ...second }, active]));
  expect(button('点击给 1 号看')).toBeTruthy();
  fireEvent.click(button('下一步'));
  expect(screen.getByText('2 / 2')).toBeTruthy();
  fireEvent.click(button('上一张'));
  expect(back().disabled).toBe(false);
  expect(back().getAttribute('aria-description')).toBe('有信息待你展示');
  fireEvent.click(back());
  expect(screen.getByText('2 / 2')).toBeTruthy();
  expect(back().disabled).toBe(true);
  expect(button('点击给 1 号看')).toBeTruthy();
  fireEvent.click(button('下一步'));
  expect(button('点击给 2 号看')).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: '占卜师' }));
  expect(back().disabled).toBe(false);
  fireEvent.click(back());
  expect(button('点击给 2 号看')).toBeTruthy();
  fireEvent.click(button('下一步'));
  expect(screen.getByRole('tab', { name: '僧侣', selected: true })).toBeTruthy();
  view.rerender(live([first, repeat, second, { ...active, status: 'done' }, { ...active, id: 'last', groupId: 'fourth-role', roleId: 'Imp' }]));
  expect(screen.getByRole('tab', { name: '小恶魔', selected: true })).toBeTruthy();
  expect(back().disabled).toBe(true);
  fireEvent.click(screen.getByRole('tab', { name: '占卜师' }));
  const group = { groupId: 'fourth-role', roleId: 'Imp' };
  view.rerender(live([first, repeat, second, receipt('a', 3, { ...group, cardRecipientId: 's3' }),
    receipt('b', 4, { ...group, cardRecipientId: 's4' })]));
  expect(screen.getByRole('tab', { name: '占卜师', selected: true })).toBeTruthy();
  fireEvent.click(back());
  expect(screen.getByRole('tabpanel').textContent).toContain('请分别告知以下玩家');
  expect(button('点击给 3 号看')).toBeTruthy();
  expect(button('点击给 4 号看')).toBeTruthy();
  expect(screen.getAllByRole('tab').at(-1)?.getAttribute('aria-label')).toBe('黎明结算');
  expect(screen.queryByRole('button', { name: '进入白天' })).toBeNull();
  fireEvent.click(button('下一步'));
  expect(screen.getByRole('tab', { name: '黎明结算', selected: true })).toBeTruthy();
  expect(props.send).not.toHaveBeenCalled();
  expect(transport).not.toHaveBeenCalled();
  fireEvent.click(within(screen.getByRole('tabpanel')).getByRole('button', { name: '进入白天' }));
  expect(props.send).toHaveBeenCalledExactlyOnceWith({ type: 'dawn' });
  view.rerender(panel([first]));
  fireEvent.click(screen.getByRole('tab', { name: '占卜师' }));
  expect(screen.getByRole('tabpanel').textContent).toContain('已告知');
  expect(screen.queryByRole('button', { name: '停止自动' })).toBeNull();
});

it('offers live dawn on an empty night only after the server completes it', () => {
  const state = { id: 'live', mode: 'live-storytelling' as const, hostId: 'host', actors: [], clockNow: 0, tasks: [], snapshot: networkSnapshot() };
  const session = new SimulationSession(state, async () => ({ state }));
  const snapshot = hostSnapshot({ unifiedActions: true, round: 2 });
  const panel = () => <LiveProvider session={session} state={state}>
    <DecisionsPanel snapshot={snapshot} room={room} send={() => true} begin={() => {}} now={0} confirm={() => {}} />
  </LiveProvider>;
  const view = render(panel());
  expect(screen.queryByRole('button', { name: '进入白天' })).toBeNull();
  snapshot.phaseCompletions = [{ phaseKey: 'N2', publicationId: 'night-done', completedAt: 0 }];
  view.rerender(panel());
  expect(screen.getByRole('tab', { name: '黎明结算', selected: true })).toBeTruthy();
  expect(screen.getByRole('button', { name: '进入白天' })).toBeTruthy();
});

function routine(id: string, stepIndex: number, patch: Partial<NightAction> = {}): NightAction {
  return chosen(id, stepIndex, { roleId: 'Monk', cardFamily: 'review', decisionKind: 'storyteller', decisionType: 'confirmation',
    cardReference: { action: 'protect', targets: [2], impaired: false }, targets: [],
    ...patch });
}
const seats = hostSnapshot().seats;

it('preserves an independent storyteller selection followed by a private message for every registered role', () => {
  for (const role of officialCharacters) {
    const common = { roleId: journalRoleId(role.id), actorId: 's1' };
    const first = chosen('actor', 1, { ...common, targets: ['s2'] });
    const second = chosen('host', 2, { ...common, decisionKind: 'storyteller', choiceContext: '指定玩家',
      targets: ['s3'], content: { type: 'selection', seats: [3], roles: [] } });
    const send = receipt('notice', 3, { ...common, cardRecipientId: 's3',
      information: { ...receipt().information!, messageType: 'roleInPlay', roleId: common.roleId },
      content: { type: 'information', message: { type: 'roleInPlay', role: role.id } } });
    const timeline = composeStorytellerTimeline([first, second, send], seats);
    expect(timeline.map(item => item.id), role.id).toEqual(['actor', 'host', 'notice']);
    expect(timeline.flatMap(item => item.action.effects ?? []), role.id).toEqual([]);
    expect(storytellerTimelineGroups(timeline, seats), role.id).toHaveLength(1);
  }
});

it('keeps choices for fake recognition, grants and unrelated subsequent reviews', () => {
  const minion = chosen('fake', 1, { roleId: 'Lunatic', decisionKind: 'storyteller', targets: ['s3'] });
  const reveal = receipt('recognition', 2, { roleId: 'Lunatic', cardRecipientId: 's1',
    information: { ...receipt().information!, messageType: 'evilRecognition', channel: 'setup' } });
  const gift = chosen('gift', 3, { roleId: 'Boffin', decisionKind: 'storyteller', decisionType: 'chooseRole', targets: [], roleTargets: ['Sailor'] });
  const confirmation = routine('review', 4, { roleId: 'Boffin', cardReference: { action: 'grantAbility', targets: [4], role: 'sailor' } });
  const other = { ...gift, id: 'other', actionId: 'other' };
  expect(composeStorytellerTimeline([minion, reveal, gift, confirmation, other], seats).map(item => item.id))
    .toEqual(['fake', 'recognition', 'gift', 'review', 'other']);
  expect(roleReadOnlyPrompt(minion, 'storyteller')).toContain('假爪牙');
  expect(roleReadOnlyPrompt(gift, 'storyteller')).toContain('为恶魔选定');
});

it('keeps multiple first-night deliveries in one queue entry without replacing either message', () => {
  const slot = { id: 'group', night: 1, actorSeat: 2, roleId: 'system-evil-information', state: 'completed' as const,
    targets: [], roleTargets: [], setup: { kind: 'minionRecognition' as const, recipientSeats: [2, 3] } };
  const deliveries = ['2', '3'].map((id, index) => receipt('sent-' + id, index, { groupId: slot.id, round: 1, cardRecipientId: id,
    information: { ...receipt().information!, messageType: 'teamRecognition', channel: 'setup' } }));
  const queue = projectStorytellerQueue({ actions: [slot] }, deliveries, 1, id => id ?? '');
  const timeline = composeStorytellerTimeline(queue, seats);
  expect(timeline.map(item => item.sourceIds)).toEqual([['sent-2', 'sent-3']]);
  expect(timeline[0]?.action.parallelDeliveries?.map(row => row.recipientId)).toEqual(['2', '3']);
  expect(storytellerTimelineGroups(timeline, seats)).toHaveLength(1);
});

it('never substitutes another recipient or a different group for a private answer', () => {
  const first = chosen('target', 1, { actorId: 's1', roleId: 'Fortuneteller' });
  const notice = receipt('notice', 2, { actorId: 's1', roleId: 'Fortuneteller', cardRecipientId: 's3' });
  expect(composeStorytellerTimeline([first, notice], seats)).toHaveLength(2);
  const entries = [first, { ...notice, groupId: 'other' }].map(action => ({ id: action.id, phaseKey: 'N1' as const, action }));
  expect(composePlayerTimeline(entries)).toHaveLength(2);
  expect(composePlayerTimeline([entries[0]!, { id: 'mismatch', phaseKey: 'N1', action: { ...notice,
    information: { ...notice.information!, playerIds: ['s4', 's5'] } } }])).toHaveLength(2);
});

it('keeps twin selection separate and displays both private receipts side by side on the second card', () => {
  const pair = chosen('pair', 1, { actorId: 's4', roleId: 'Eviltwin', decisionKind: 'storyteller', targets: ['s2'] });
  const reveal = (to: string, from: string, role: string) => receipt('for-' + to, to === 's4' ? 2 : 3, {
    roleId: to === 's4' ? 'Eviltwin' : '', cardRecipientId: to,
    information: { ...receipt().information!, messageType: 'playerRole', playerIds: [from], roleId: role,
      text: to === 's4' ? '2号的角色是博学者。' : '4号的角色是邪恶双子。' },
  });
  const own = reveal('s4', 's2', 'Savant');
  const other = reveal('s2', 's4', 'Eviltwin');
  const timeline = composeStorytellerTimeline([pair, own, other], seats);
  expect(timeline.map(item => item.sourceIds)).toEqual([['pair'], ['for-s4', 'for-s2']]);
  expect(timeline[1]!.action.parallelDeliveries?.map(row => [row.recipientId, row.information.roleId]))
    .toEqual([['s4', 'Savant'], ['s2', 'Eviltwin']]);
  expect(timeline.flatMap(item => item.action.effects ?? [])).toEqual([]);
  expect(storytellerTimelineGroups(timeline, seats).map(group => group.cards.length)).toEqual([2]);
  render(<ActionCard action={timeline[1]!.action} host snapshot={hostSnapshot()} send={() => true} begin={() => {}} now={0} />);
  const rows = within(screen.getByLabelText('送达明细')).getAllByRole('listitem');
  expect(rows.map(row => row.textContent)).toEqual([expect.stringMatching(/4号.*2号.*博学者/), expect.stringMatching(/2号.*4号.*邪恶双子/)]);
  expect(screen.queryByLabelText('特殊提示')).toBeNull();
});

it('does not group a repeated recipient, different message kind, intervening step, failed send or different activation', () => {
  const a = receipt('a', 1, { cardRecipientId: 's2' });
  for (const patch of [{ cardRecipientId: 's2' }, { actionId: 'another' }, { groupId: 'another' }, { phaseKey: 'N2' },
    { stepIndex: 3 }, { cardStage: 'failed' }, { effects: ['实际受到保护'] },
    { information: { ...a.information!, messageType: 'roleInPlay' } }] as Partial<NightAction>[]) {
    expect(composeStorytellerTimeline([a, receipt('b', 2, { cardRecipientId: 's3', ...patch })], seats)).toHaveLength(2);
  }
});

it('shows the first night control after dealing, then one interactive twin slot alongside passive setup results', () => {
  const done = chosen('drunk-choice', 1, { preparation: true, round: 1, actorId: '2', roleId: 'Villageidiot',
    decisionKind: 'storyteller', targets: ['1'], content: { type: 'selection', seats: [1], roles: [] } });
  const snapshot = hostSnapshot({ phase: 'setup', rolesDealt: true, lifecycle: 'ready', queue: [done],
    seats: seats.map(seat => ({ ...seat, id: String(seat.number) })) });
  const props = { room, snapshot, send: vi.fn(() => true), begin: vi.fn(), now: 0, confirm: vi.fn() };
  const view = render(<DecisionsPanel {...props} />);
  expect(screen.queryByRole('tab')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '进入首夜' }));
  expect(props.send).toHaveBeenCalledExactlyOnceWith({ type: 'night' });

  const pending = chosen('pair-choice', 2, { groupId: 'night:4', actionId: 'night:4', actorId: '4', roleId: 'Eviltwin',
    round: 1, decisionKind: 'storyteller', targets: [], stage: 'decision', status: 'active', cardStage: 'editing',
    canAnswer: true, targetCount: 1, eligiblePlayers: ['1', '2', '3'],
    decision: { ...targetAction().decision!, id: 'pair-question', kind: 'storyteller', actorSeat: 4, ownerSeat: undefined,
      roleId: 'eviltwin', candidates: [1, 2, 3], min: 1, max: 1 } });
  const actions = [4, 2, 3].map(seat => ({ id: 'night:' + seat, night: 1, actorSeat: seat,
    roleId: seat === 4 ? 'eviltwin' : 'villageidiot', state: seat === 4 ? 'running' as const : 'queued' as const, targets: [], roleTargets: [] }));
  const queue = projectStorytellerQueue({ actions }, [done, pending], 1, id => id === 'eviltwin' ? 'Eviltwin' : 'Villageidiot');
  const groups = storytellerTimelineGroups(composeStorytellerTimeline(queue), snapshot.seats);
  expect(groups.map(group => [group.label, group.cards.map(card => card.id)])).toEqual([
    ['邪恶双子', ['pair-choice']], ['村夫', ['drunk-choice', 'night:2']], ['村夫', ['night:3']],
  ]);
  view.rerender(<DecisionsPanel {...props} snapshot={{ ...snapshot, phase: 'night', lifecycle: 'running', queue }} />);
  expect(screen.getByRole('tab', { name: '邪恶双子', selected: true })).toBeTruthy();
  expect(screen.getByRole('button', { name: '选择 1 名玩家' })).toBeTruthy();
  fireEvent.click(screen.getAllByRole('tab', { name: '村夫' })[0]!);
  expect(screen.getByRole('tabpanel').textContent).toContain('醉酒');
  fireEvent.click(screen.getByRole('button', { name: /回到当前行动/ }));
  expect(screen.getByRole('tab', { name: '邪恶双子', selected: true })).toBeTruthy();
});

it('只合并一次直接裁定中的多名死者，保留分次裁定', () => {
  const death = (seat: number, actionId: string) => chosen(String(seat), seat, { roleId: 'Yaggababble', actionId,
    decisionKind: undefined, decisionType: undefined, cardFamily: 'result',
    content: { type: 'status', key: 'history.settled', targets: [seat] },
    cardActualResult: { type: 'death.resolved', outcome: 'killed', seat, sourceSeat: 5 } });
  const items = composeStorytellerTimeline([death(1, 'a'), death(2, 'a'), death(3, 'b')], seats);
  expect(items.map(item => item.sourceIds)).toEqual([['1', '2'], ['3']]);
  expect(items[0]?.action.targets).toEqual(['s1', 's2']);
});

it('keeps the original target and attaches an actual death as its consequence only in the same action', () => {
  const choice = chosen('bet', 0, { roleId: 'Gambler', targets: ['s3'] });
  const death = chosen('loss', 1, { roleId: 'Gambler', targets: ['s2'], decisionKind: undefined, decisionType: undefined,
    cardFamily: 'result', content: { type: 'status', key: 'history.settled', targets: [2] },
    cardActualResult: { type: 'death.resolved', outcome: 'killed', seat: 2 } });
  const separate = { ...death, id: 'other', actionId: 'unrelated' };
  const items = composeStorytellerTimeline([choice, death, separate], seats);
  expect(items.map(item => item.sourceIds)).toEqual([['bet', 'loss'], ['other']]);
  expect(items[0]?.action.targets).toEqual(['s3']);
  expect(items[0]?.action.outcomes?.join('')).toMatch(/2号.*死亡/);
  expect(items[0]?.action.effects ?? []).toEqual([]);
  const snapshot = hostSnapshot({ queue: [choice, death] });
  render(<DecisionsPanel snapshot={snapshot} room={room} send={() => true} begin={() => {}} now={0} confirm={() => {}} />);
  fireEvent.click(screen.getByRole('tab', { name: '赌徒' }));
  expect(screen.getByRole('status').textContent).toContain('2号死亡');
  expect(screen.queryByLabelText('特殊提示')?.textContent ?? '').not.toContain('死亡');
  const protectedDeath = { ...death, cardActualResult: { type: 'death.resolved', outcome: 'prevented', seat: 2 },
    effects: ['2号受到僧侣保护，本次不会死亡。'] };
  const protectedChoice = composeStorytellerTimeline([choice, protectedDeath], seats)[0]!.action;
  expect(protectedChoice.effects).toEqual(protectedDeath.effects);
  expect(protectedChoice.outcomes ?? []).toEqual([]);
});

it('describes a group selection by its purpose even when the player also uses their personal power', () => {
  const proposal = chosen('care', 0, { roleId: 'Poisoner', content: { type: 'selection', seats: [3], roles: [], prompt: '请选择今晚照看小怪宝的玩家。' },
    choiceContext: '照看小怪宝' });
  expect(roleReadOnlyPrompt(proposal, 'player')).toContain('照看小怪宝');
  expect(roleReadOnlyPrompt(proposal, 'player')).not.toContain('下毒');
});

it('groups bluff sending with the scheduled Demon action without sharing its choice payload', () => {
  const actions = [
    { id: 'bluffs', night: 1, actorSeat: 5, roleId: 'pukka', state: 'completed' as const, targets: [], roleTargets: [], setup: { kind: 'demonBluffs' as const, recipientSeats: [5] } },
    { id: 'pukka', night: 1, actorSeat: 5, roleId: 'pukka', state: 'running' as const, targets: [2], roleTargets: [] },
  ];
  const cards = [chosen('bluff-card', 0, { round: 1, roleId: '__bluffs', groupId: 'bluffs', targets: [], roleTargets: ['Chef', 'Monk', 'Empath'] }),
    chosen('poison-card', 0, { round: 1, roleId: 'Pukka', groupId: 'pukka', targets: ['s2'] })];
  const queue = projectStorytellerQueue({ actions }, cards, 1, role => role === 'pukka' ? 'Pukka' : role ?? '');
  const groups = storytellerTimelineGroups(composeStorytellerTimeline(queue, seats), seats);
  expect(groups.map(group => [group.label, group.cards.length])).toEqual([['普卡', 2]]);
  expect(queue.map(card => [card.id, card.targets, card.roleTargets])).toEqual([
    ['bluff-card', [], ['Chef', 'Monk', 'Empath']], ['poison-card', ['s2'], []],
  ]);
  expect(queue[1]?.status).toBe('active');
});

it('shows one upcoming collective kill without dropping independent players or live decisions', () => {
  const slot = (actorSeat: number, roleId: string) => ({ id: 'slot-' + actorSeat, night: 2, roleId, actorSeat,
    state: 'queued' as const, targets: [], roleTargets: [] });
  const actions = [slot(1, 'legion'), slot(2, 'legion'), slot(3, 'villageidiot'), slot(4, 'villageidiot')];
  const project = (cards: NightAction[]) => projectStorytellerQueue({ actions }, cards, 2, id => id ?? '');
  expect(project([]).map(a => a.actorId)).toEqual(['1', '3', '4']);
  const active: NightAction = { ...targetAction(), roleId: 'legion', groupId: 'slot-2', actorId: '2', round: 2, phaseKey: 'N2' };
  expect(project([active]).map(a => a.actorId)).toEqual(['2', '3', '4']);
});

it('groups system-owned recognition across its real audiences and bluffs with the Demon ability', () => {
  const actions = [
    { id: 'minions', night: 1, actorSeat: 3, roleId: 'system-evil-information', state: 'completed' as const, targets: [], roleTargets: [], setup: { kind: 'minionRecognition' as const, recipientSeats: [3] } },
    { id: 'demon', night: 1, actorSeat: 5, roleId: 'system-evil-information', state: 'completed' as const, targets: [], roleTargets: [], setup: { kind: 'demonRecognition' as const, recipientSeats: [5] } },
    { id: 'bluffs', night: 1, actorSeat: 5, roleId: 'system-evil-information', state: 'completed' as const, targets: [], roleTargets: [], setup: { kind: 'demonBluffs' as const, recipientSeats: [5] } },
    { id: 'pukka', night: 1, actorSeat: 5, roleId: 'pukka', state: 'running' as const, targets: [2], roleTargets: [] },
  ];
  const queue = projectStorytellerQueue({ actions }, [], 1, role => role === 'pukka' ? 'Pukka' : role ?? '');
  const groups = storytellerTimelineGroups(composeStorytellerTimeline(queue, seats), seats);
  expect(groups.map(group => [group.label, group.cards.length])).toEqual([['邪恶互认', 2], ['普卡', 2]]);
  expect(queue.map(card => card.actorId)).toEqual(['3', '5', '5', '5']);
});

it('evolves the viewed Fortune Teller card through waiting, editing and delivery while routing the current decision', () => {
  const setup = chosen('red-herring', 0, { decisionKind: 'storyteller', targets: ['s4'], setup: 'redHerring' });
  const waiting = chosen('choice', 1, { stage: 'choose', status: 'active', cardStage: 'waitingPlayer', targets: [],
    decision: targetAction('Fortuneteller', false).decision });
  const send = vi.fn(() => true);
  const props = { room, send, begin: () => {}, now: 0, confirm: () => {} };
  const view = render(<DecisionsPanel {...props} snapshot={hostSnapshot({ queue: [setup, waiting] })} />);
  const panel = screen.getByRole('tabpanel');
  expect(screen.getByLabelText('当前步骤与总步骤').textContent).toBe('2 / 2');
  fireEvent.click(screen.getByRole('button', { name: '上一步' }));
  const setupPanel = screen.getByRole('tabpanel');
  const back = screen.getByRole('button', { name: '回到当前行动' });
  expect(back.hasAttribute('aria-description')).toBe(false);
  view.rerender(<DecisionsPanel {...props} snapshot={hostSnapshot({ queue: [setup, chosen(), editor()] })} />);
  expect(screen.getByRole('tabpanel')).toBe(setupPanel);
  expect(back.getAttribute('aria-description')).toBe('有行动待你决策');
  fireEvent.click(back);
  expect(back.hasAttribute('aria-description')).toBe(false);
  expect(screen.getByRole('tabpanel')).toBe(panel);
  expect(screen.getByLabelText('当前步骤与总步骤').textContent).toBe('2 / 2');
  expect(within(panel).getByRole('region', { name: '待发送的信息' }).textContent).toContain('玩家2');
  fireEvent.click(within(panel).getByRole('button', { name: '确认发送' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'answer', actionId: 'information-question', answer: message });
  const settled = editor({ decision: undefined, stage: 'complete', status: 'done', cardStage: 'settled',
    information: receipt().information, content: { type: 'information', message } });
  view.rerender(<DecisionsPanel {...props} snapshot={hostSnapshot({ queue: [setup, chosen(), settled, receipt()] })} />);
  const panels = screen.getAllByRole('tabpanel', { hidden: true });
  expect(panels).toHaveLength(3);
  const settledPanel = panels.find(item => item.textContent?.includes('已发送'))!;
  expect(settledPanel.textContent).toContain('保留本次登记依据。');
});

it('keeps a routine confirmation on its chosen target and submits its current card ID', () => {
  const choice = chosen('protection-choice', 0, { roleId: 'Monk', targets: ['s2'] });
  const confirmation = routine('protection-confirmation', 2, { stage: 'decision', status: 'active', canAnswer: true, cardStage: 'editing',
    decision: { ...targetAction('Monk').decision!, id: 'confirm-decision', kind: 'storyteller', ownerSeat: undefined,
      type: 'confirmation', reference: { action: 'protect', targets: [2], impaired: false } } });
  const send = vi.fn(() => true);
  const props = { room, send, begin: () => {}, now: 0, confirm: () => {} };
  const view = render(<DecisionsPanel {...props} snapshot={hostSnapshot({ queue: [choice, confirmation] })} />);
  const panel = screen.getByRole('tabpanel');
  expect(screen.getByLabelText('当前步骤与总步骤').textContent).toBe('1 / 1');
  fireEvent.click(within(panel).getByRole('button', { name: '确认行动' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'answer', actionId: 'protection-confirmation', answer: { confirmed: true } });
  view.rerender(<DecisionsPanel {...props} snapshot={hostSnapshot({ queue: [choice, { ...confirmation,
    decision: undefined, stage: 'complete', status: 'done', cardStage: 'settled', effects: ['本次行动已生效。'] }] })} />);
  const settledPanel = screen.getAllByRole('tabpanel', { hidden: true }).find(item => item.textContent?.includes('本次行动已生效。'))!;
  expect(settledPanel.textContent).toContain('玩家2');
});

it('keeps each knife, required ruling and passive result independent within one causal action', () => {
  const first = chosen('knife-1', 0, { roleId: 'Po', targets: ['s2'] });
  const second = chosen('knife-2', 5, { roleId: 'Po', targets: ['s3'] });
  const death = chosen('death-1', 3, { roleId: 'Po', cardFamily: 'result', decisionKind: undefined, decisionType: undefined,
    targets: ['s2'], content: { type: 'status', key: 'history.settled', targets: [2] } });
  const required = routine('required-registration', 8, { roleId: 'Po' });
  const protection = { ...death, id: 'protected', stepIndex: 9, roleId: 'Monk', actorId: 's4', content: { type: 'status' as const, key: 'history.protected' as const, targets: [3] } };
  const items = composeStorytellerTimeline([first, routine('confirm-1', 2, { roleId: 'Po' }), death, second,
    routine('confirm-2', 7, { roleId: 'Po', cardReference: { action: 'kill', targets: [3] } }), required, protection], seats);
  expect(items.map(item => item.id)).toEqual(['knife-1', 'death-1', 'knife-2', 'required-registration', 'protected']);
  expect(items[0]?.action.targets).toEqual(['s2']);
  expect(items[2]?.action.targets).toEqual(['s3']);
});

it('keeps a paired answer and its confirmation together without merging unrelated role choices', () => {
  const pick = chosen('target', 1, { roleId: 'Gambler', targets: ['s2'] });
  const role = chosen('role', 2, { roleId: 'Gambler', targets: [], roleTargets: ['Soldier'], decisionKind: undefined,
    decisionType: undefined, content: { type: 'selection', seats: [], roles: ['soldier'] } });
  const confirm = routine('review', 3, { roleId: 'Gambler', cardReference: { targets: [2], guessedRole: 'soldier' } });
  const timeline = composeStorytellerTimeline([pick, role, confirm], seats);
  expect(timeline.map(row => row.sourceIds)).toEqual([['target', 'role', 'review']]);
  expect(timeline[0]!.action).toMatchObject({ id: 'review', targets: ['s2'], roleTargets: ['Soldier'] });
  expect(composeStorytellerTimeline([pick, { ...role, actionId: 'other' }], seats)).toHaveLength(2);
});

it('continues a target then role choice on its first anchor while retaining the current command ID', () => {
  const first = chosen('target-step', 0, { roleId: 'Cerenovus', targets: ['s2'] });
  const second = chosen('role-step', 1, { roleId: 'Cerenovus', decisionType: 'chooseRole', targets: [], roleTargets: ['Chef'] });
  const items = composeStorytellerTimeline([second, first], seats);
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({ id: 'target-step', sourceIds: ['target-step', 'role-step'],
    action: { id: 'role-step', targets: ['s2'], roleTargets: ['Chef'] } });
});

it('retains the selected role and actual target when confirming a routine role choice', () => {
  const choice = chosen('role-choice', 0, { roleId: 'Courtier', decisionType: 'chooseRole', targets: [], roleTargets: ['Chef'] });
  const confirmation = routine('role-confirm', 1, { roleId: 'Courtier', cardReference: { action: 'inebriate', role: 'chef', targets: [2] } });
  expect(composeStorytellerTimeline([choice, confirmation], seats)).toMatchObject([
    { id: 'role-choice', action: { id: 'role-confirm', targets: ['s2'], roleTargets: ['Chef'] } },
  ]);
  expect(composeStorytellerTimeline([choice, { ...confirmation, cardReference: { role: 'empath', targets: [2] } }], seats)).toHaveLength(2);
});

it('attaches one delivered message to its editor and retains repeated messages and notifications', () => {
  const sent = editor({ decision: undefined, stage: 'complete', status: 'done', cardStage: 'settled',
    information: receipt().information, content: { type: 'information', message } });
  const notice = receipt('identity', 9, { information: { ...receipt().information!, messageType: 'identity', channel: 'setup', roleId: 'Imp' },
    content: { type: 'information', message: { type: 'identity', role: 'imp', alignment: 'evil' } } });
  expect(composeStorytellerTimeline([sent, receipt(), receipt('repeated', 7), notice], seats).map(item => item.id))
    .toEqual(['information-question', 'repeated', 'identity']);
});

it('does not guess missing historical question metadata or join another causal action', () => {
  const unknown = chosen('unknown', 0, { decisionKind: undefined, decisionType: undefined });
  const another = editor({ id: 'another-question', actionId: 'another-action' });
  const sent = editor({ decision: undefined, stage: 'complete', content: { type: 'information', message } });
  expect(composeStorytellerTimeline([unknown, sent, another, receipt()], seats).map(item => item.id))
    .toEqual(['unknown', 'information-question', 'another-question']);
  const unmatched = composeStorytellerTimeline([chosen(), receipt('different-phase', 7, { phaseKey: 'N2' }),
    receipt('different-source', 8, { actorId: 's4' })], seats);
  expect(unmatched).toHaveLength(3);
  const otherTargets = receipt('other-targets', 7, {
    information: { ...receipt().information!, playerIds: ['s4', 's5'] },
    content: { type: 'information', message: { ...message, players: [{ seat: 4 }, { seat: 5 }] } },
  });
  expect(composeStorytellerTimeline([chosen(), otherTargets], seats)).toHaveLength(2);
});

it('distinguishes a madness execution decision from an applied requirement and actual execution', () => {
  const action = chosen('madness-ruling', 0, { roleId: 'Cerenovus', decisionKind: 'storyteller', decisionType: 'madness',
    cardReference: { action: 'madness', targets: [2], role: 'chef', evidence: '公开证据' } });
  expect(confirmationPresentation(action).actionLabel).toBe('疯狂处决裁定');
  render(<ActionCard action={{ ...action, cardActualResult: { type: 'ruling.made', answer: false } }}
    snapshot={hostSnapshot()} host begin={() => {}} send={() => true} now={0} />);
  const targets = screen.getByRole('region', { name: '行动目标' });
  expect(targets.textContent).toContain('2号');
  expect(within(targets).getByText('否')).toBeTruthy();
  expect([
    { type: 'ruling.made', answer: false },
    { type: 'action.resolved', outcome: 'scheduled' },
    { type: 'execution.resolved', seat: 2, died: false },
  ].map(cardActualResult => confirmationPresentation({ ...action, cardActualResult }).historyPrompt)).toEqual([
    '疯狂裁定决定不处决：', '疯狂裁定决定处决：', '疯狂裁定触发处决：',
  ]);
});
