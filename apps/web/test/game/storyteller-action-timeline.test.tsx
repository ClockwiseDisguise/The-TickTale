// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { NightAction } from '../../src/features/game/model';
import { composeStorytellerTimeline, storytellerTimelineGroups } from '../../src/features/game/actions/storytellerTimeline';
import { projectStorytellerQueue } from '../../src/features/game/adapter/projectStorytellerQueue';
import { DecisionsPanel } from '../../src/features/game/panels/DecisionsPanel';
import { hostSnapshot, room, targetAction } from '../fixtures/snapshots';
import { confirmationPresentation } from '../../src/features/game/actions/actionReferenceCopy';
import { roleReadOnlyPrompt } from '../../src/features/game/actions/rolePresentation';

afterEach(cleanup);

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
function routine(id: string, stepIndex: number, patch: Partial<NightAction> = {}): NightAction {
  return chosen(id, stepIndex, { roleId: 'Monk', cardFamily: 'review', decisionKind: 'storyteller', decisionType: 'confirmation',
    cardReference: { action: 'protect', targets: [2], impaired: false }, targets: [],
    ...patch });
}
const seats = hostSnapshot().seats;

it('keeps the choice and both private receipts as three steps in a single role tab', () => {
  const pair = chosen('pair', 1, { actorId: 's4', roleId: 'Eviltwin', decisionKind: 'storyteller', targets: ['s2'] });
  const reveal = (to: string, from: string, role: string) => receipt('for-' + to, to === 's4' ? 2 : 3, {
    roleId: to === 's4' ? 'Eviltwin' : '', cardRecipientId: to,
    information: { ...receipt().information!, messageType: 'playerRole', playerIds: [from], roleId: role },
  });
  const own = reveal('s4', 's2', 'Savant');
  const other = reveal('s2', 's4', 'Eviltwin');
  const timeline = composeStorytellerTimeline([pair, own, other], seats);
  expect(timeline.map(item => item.sourceIds)).toEqual([['pair'], ['for-s4'], ['for-s2']]);
  expect(timeline.map(item => item.action.cardRecipientId)).toEqual([undefined, 's4', 's2']);
  expect(timeline.flatMap(item => item.action.effects ?? [])).toEqual([]);
  expect(storytellerTimelineGroups(timeline, seats).map(group => group.cards.length)).toEqual([3]);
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
  view.rerender(<DecisionsPanel {...props} snapshot={hostSnapshot({ queue: [setup, chosen(), editor()] })} />);
  expect(screen.getByRole('tabpanel')).toBe(setupPanel);
  fireEvent.click(screen.getByRole('button', { name: /回到当前行动/ }));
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
  expect([
    { type: 'ruling.made', answer: false },
    { type: 'action.resolved', outcome: 'scheduled' },
    { type: 'execution.resolved', seat: 2, died: false },
  ].map(cardActualResult => confirmationPresentation({ ...action, cardActualResult }).historyPrompt)).toEqual([
    '疯狂裁定决定不处决：', '疯狂裁定决定处决：', '疯狂裁定触发处决：',
  ]);
});
