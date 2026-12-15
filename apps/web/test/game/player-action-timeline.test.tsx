// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { NightAction } from '../../src/features/game/model';
import type { NightInformation } from '../../src/features/game/night/types';
import { MyRolePanel } from '../../src/features/game/panels/MyRolePanel';
import { playerSnapshot, room, targetAction } from '../fixtures/snapshots';
import { journalEntry } from '../fixtures/journal';
import type { BeginSelection } from '../../src/features/game/selection/types';
import { informationReceipt, ownInformationEntries } from '../../src/features/game/journal/journalRendering';

afterEach(cleanup);

const results: [string, NightInformation['messageType'], Partial<NightInformation>][] = [
  ['Fortuneteller', 'demonAmongTwo', { playerIds: ['s2', 's3'], value: false }],
  ['Chambermaid', 'wokeCount', { value: 1 }],
  ['Ravenkeeper', 'playerRole', { playerIds: ['s2'], roleId: 'Monk' }],
  ['Dreamer', 'dreamerRoles', { playerIds: ['s2'], roleIds: ['Monk', 'Imp'] }],
  ['Seamstress', 'sameAlignment', { playerIds: ['s2', 's3'], value: true }],
];
function selection(roleId = 'Fortuneteller', patch: Partial<NightAction> = {}): NightAction {
  const { decision: _, ...base } = targetAction(roleId);
  return { ...base, id: 'choice', actionId: 'own-action:1', phaseKey: 'N1', stepIndex: 0,
    stage: 'complete', status: 'done', cardStage: 'accepted', targets: ['s2', 's3'], ...patch };
}
function receipt(roleId = 'Fortuneteller', messageType: NightInformation['messageType'] = 'demonAmongTwo', patch: Partial<NightInformation> = {}): NightInformation {
  return { id: 'receipt', actionId: 'own-action:1', channel: 'ability', sourceRoleId: roleId,
    phaseKey: 'N1', round: 1, messageType, playerIds: ['s2', 's3'], value: false, text: '本次结果', ...patch };
}
function open(actions: NightAction[], information: NightInformation[] = []) {
  return render(<MyRolePanel room={{ ...room, viewer: 'player' }} snapshot={playerSnapshot({
    myRole: { roleId: actions[0]?.roleId ?? 'Fortuneteller', faction: 'good' },
    myAction: actions.at(-1), actionHistory: actions, nightInformation: information,
  })} send={() => true} begin={() => {}} now={0} />);
}

it.each([['Yaggababble', 'secretPhrase', '我再想一想'], ['Mezepheles', 'secretWord', '风信子']] as const)(
  'displays the authorized plain text delivered to %s', (role, type, text) => {
    const info = receipt(role, type, { text, playerIds: [], value: undefined });
    open([selection(role, { targets: [], information: info, cardStage: 'delivered' })]);
    expect(screen.getByRole('tabpanel').textContent).toContain(text);
  });

it('pairs assignments in the chooser’s order, including their latest answer', () => {
  const action = selection('Kazali', { choiceOperation: 'assign', targets: ['s3', 's2'] });
  const steps = ['Witch', 'Poisoner'].map((role, i) => selection('Kazali', {
    id: 'role' + i, stepIndex: i + 1, targets: [], roleTargets: [role],
    choiceOperation: 'assign', choiceIndex: i + 1, choiceTotal: 2,
  }));
  open([action, ...steps]);
  const panel = screen.getByRole('tabpanel');
  expect(panel.querySelectorAll('.action-card')).toHaveLength(1);
  expect(panel.textContent).toMatch(/3号.*女巫.*2号.*投毒者/);
});

it.each(results)('keeps the %s selection and delivered result in one visual card', (roleId, type, result) => {
  const info = receipt(roleId, type, { playerIds: [], ...result });
  // Native room cards retain both records for command routing and audit history.
  const targets = roleId === 'Dreamer' || roleId === 'Ravenkeeper' ? ['s2'] : ['s2', 's3'];
  open([selection(roleId, { targets }), selection(roleId, { id: 'delivered', stepIndex: 1, cardStage: 'delivered', targets: [], information: info })]);
  expect(screen.getByLabelText('当前张数与总张数').textContent).toBe('1 / 1');
  const panel = screen.getByRole('tabpanel');
  expect(within(panel).getByRole('status').textContent).toBe('已收到');
  expect(panel.textContent).toContain('玩家2');
  if (roleId === 'Chambermaid') expect(panel.textContent).toContain('玩家3');
});

it('updates the same viewed card when a journal receipt arrives after acceptance', () => {
  const props = { room: { ...room, viewer: 'player' as const }, send: () => true, begin: () => {}, now: 0 };
  const accepted = selection();
  const snapshot = playerSnapshot({ myRole: { roleId: 'Fortuneteller', faction: 'good' }, myAction: undefined, actionHistory: [accepted] });
  const view = render(<MyRolePanel {...props} snapshot={snapshot} />);
  const panel = screen.getByRole('tabpanel');
  view.rerender(<MyRolePanel {...props} snapshot={{ ...snapshot, nightInformation: [receipt()] }} />);
  expect(screen.getByRole('tabpanel')).toBe(panel);
  expect(screen.getByLabelText('当前张数与总张数').textContent).toBe('1 / 1');
  expect(within(panel).getByRole('status').textContent).toBe('已收到');
});

it('preserves repeated receipts and independent identity notifications', () => {
  open([selection()], [receipt(), receipt('Fortuneteller', 'demonAmongTwo', { id: 'second-receipt' }),
    receipt('Fortuneteller', 'identity', { id: 'identity', channel: 'setup', roleId: 'Imp' })]);
  expect(screen.getByLabelText('当前张数与总张数').textContent).toBe('3 / 3');
  expect(screen.getAllByRole('tabpanel', { hidden: true })).toHaveLength(3);
});

it('omits the initial deal from both native and journal timelines while retaining a later identity change', () => {
  const initial = journalEntry(1, { type: 'information.received', recipientSeat: 1, displayRole: 'poisoner', channel: 'setup',
    actualMessage: { type: 'identity', role: 'poisoner', alignment: 'evil' } }, { day: 0, actionId: undefined });
  const changed = journalEntry(2, { type: 'information.received', recipientSeat: 1, channel: 'setup',
    actualMessage: { type: 'identity', role: 'imp', alignment: 'evil' } }, { day: 0, actionId: 'change-role' });
  const [first, second] = ownInformationEntries([initial, changed], 1).map(entry => informationReceipt(entry, 'epoch'));
  expect(first?.initialIdentity).toBe(true);
  expect(second?.initialIdentity).toBeUndefined();
  const oldNative = selection('Poisoner', { id: 'old-native-deal', eventId: initial.id, targets: [], cardStage: 'delivered', information: { ...first!, initialIdentity: undefined } });
  const active = targetAction('Poisoner');
  render(<MyRolePanel room={{ ...room, viewer: 'player' }} snapshot={playerSnapshot({ unifiedActions: true,
    myRole: { roleId: 'Poisoner', faction: 'evil' }, myAction: active, actionHistory: [oldNative], nightInformation: [first!, second!], journal: [initial, changed],
  })} send={() => true} begin={() => {}} now={0} />);
  expect(screen.getAllByRole('tabpanel', { hidden: true })).toHaveLength(2);
  const text = screen.getAllByRole('tabpanel', { hidden: true }).map(panel => panel.textContent).join(' ');
  expect(text).not.toContain('你现在的角色是投毒者');
  expect(text).toContain('你现在的角色是小恶魔');
});

it('does not infer a connection from a matching role, targets or phase', () => {
  open([selection()], [receipt('Fortuneteller', 'demonAmongTwo', { actionId: undefined }),
    receipt('Fortuneteller', 'demonAmongTwo', { id: 'other-action', actionId: 'own-action:2' })]);
  expect(screen.getAllByRole('tabpanel', { hidden: true })).toHaveLength(3);
});

it('preserves every knife when a demon makes repeated choices in the same action', () => {
  open([0, 1, 2].map(stepIndex => selection('Po', { id: `knife:${stepIndex}`, stepIndex, targets: [`s${stepIndex + 2}`] })));
  expect(screen.getByLabelText('当前张数与总张数').textContent).toBe('3 / 3');
  expect(screen.getAllByRole('tabpanel', { hidden: true })).toHaveLength(3);
});

it.each([false, true])('composes paginated journal choices with a receipt (native receipt: %s)', native => {
  const chosen = journalEntry(1, { type: 'choice.made', choiceKind: 'player', chooserSeat: 1, displayRole: 'fortuneteller', selection: { seats: [2, 3] } }, { actionId: 'a1' });
  const delivered = journalEntry(2, { type: 'information.received', recipientSeat: 1, displayRole: 'fortuneteller', channel: 'ability',
    actualMessage: { type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 3 }], yes: false } }, { actionId: 'a1' });
  const info = informationReceipt(ownInformationEntries([delivered], 1)[0]!, 'epoch');
  const nativeReceipt = selection('Fortuneteller', { id: 'native-receipt', eventId: 'j2', actionId: 'own-action:42',
    targets: [], cardStage: 'delivered', information: { ...info, id: 'native-receipt', actionId: 'own-action:42' } });
  render(<MyRolePanel room={{ ...room, viewer: 'player' }} snapshot={playerSnapshot({ unifiedActions: true,
    myRole: { roleId: 'Fortuneteller', faction: 'good' }, myAction: native ? nativeReceipt : undefined,
    actionHistory: native ? [nativeReceipt] : [], nightInformation: [info], journal: [chosen, delivered],
  })} send={() => true} begin={() => {}} now={0} />);
  expect(screen.getByLabelText('当前张数与总张数').textContent).toBe('1 / 1');
  expect(within(screen.getByRole('tabpanel')).getByRole('status').textContent).toBe('已收到');
});

it('keeps revealed history when its raw event ID only shares a suffix with a native event', () => {
  const entry = journalEntry(2, { type: 'information.received', recipientSeat: 1, displayRole: 'fortuneteller', channel: 'ability',
    actualMessage: { type: 'demonAmongTwo', players: [{ seat: 4 }, { seat: 5 }], yes: true } }, { id: 'game:j2', actionId: 'earlier-action' });
  const info = informationReceipt(ownInformationEntries([entry], 1)[0]!, 'game:revealed');
  open([selection('Fortuneteller', { id: 'native-receipt', eventId: 'j2', targets: [], cardStage: 'delivered', information: receipt() })], [info]);
  expect(screen.getAllByRole('tabpanel', { hidden: true })).toHaveLength(2);
});

it.each(['Gambler', 'Cerenovus', 'Pithag'])('continues %s role selection in the original card and submits the current decision', roleId => {
  const chosen = selection(roleId, { targets: ['s2'] });
  const source = targetAction(roleId);
  const roleChoice: NightAction = { ...source, id: 'role-step', actionId: chosen.actionId, phaseKey: 'N1', stepIndex: 1,
    cardStage: 'editing', targetCount: 0, roleCount: 1, eligiblePlayers: [], eligibleRoles: ['Chef', 'Empath'],
    decision: { ...source.decision!, id: 'role-question', type: 'chooseRole', min: 1, max: 1, candidates: [], roles: ['chef', 'empath'] } };
  const snapshot = playerSnapshot({ myRole: { roleId, faction: 'good' }, myAction: chosen, actionHistory: [chosen] });
  const send = vi.fn(() => true);
  const begin: BeginSelection = request => request.complete(['Chef']);
  const props = { room: { ...room, viewer: 'player' as const }, send, begin, now: 0 };
  const view = render(<MyRolePanel {...props} snapshot={snapshot} />);
  const panel = screen.getByRole('tabpanel');
  view.rerender(<MyRolePanel {...props} snapshot={{ ...snapshot, myAction: roleChoice }} />);
  expect(screen.getByLabelText('当前张数与总张数').textContent).toBe('1 / 1');
  expect(screen.getByRole('tabpanel')).toBe(panel);
  expect(panel.textContent).toContain('玩家2');
  fireEvent.click(within(panel).getByRole('button', { name: '选择 1 个角色' }));
  fireEvent.click(within(panel).getByRole('button', { name: '确认选择' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'submitAction', actionId: 'role-step', roleIds: ['Chef'] });
  const completed = { ...roleChoice, stage: 'complete' as const, status: 'done' as const, cardStage: 'accepted' as const,
    decision: undefined, roleTargets: ['Chef'], canAnswer: false };
  view.rerender(<MyRolePanel {...props} snapshot={{ ...snapshot, myAction: completed }} />);
  expect(screen.getByRole('tabpanel')).toBe(panel);
  expect(within(panel).getByRole('region', { name: '已提交选择' }).textContent).toContain('厨师');
  expect(panel.textContent).toContain('玩家2');
});

it('requests an unloaded phase and keeps that phase selected when history arrives', () => {
  const current = selection('Fortuneteller', { id: 'current', actionId: 'current-action', phaseKey: 'N4' });
  const snapshot = playerSnapshot({ round: 4, myRole: { roleId: 'Fortuneteller', faction: 'good' },
    myAction: current, actionHistory: [current], journalStatus: { loading: false, hasEarlier: true } });
  const send = vi.fn(() => true);
  const props = { room: { ...room, viewer: 'player' as const }, send, begin: () => {}, now: 0 };
  const view = render(<MyRolePanel {...props} snapshot={snapshot} />);
  fireEvent.click(screen.getByRole('tab', { name: '第1夜' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'loadHistory', key: 'N1' });
  expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toContain('N1');
  view.rerender(<MyRolePanel {...props} snapshot={{ ...snapshot, actionHistory: [selection(), current], journalStatus: { loading: false, hasEarlier: false } }} />);
  expect(screen.getByRole('tab', { name: '第1夜' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.getByRole('tabpanel').textContent).toContain('玩家2');
});

it('keeps an older granted choice neutral after its native card leaves the snapshot window', () => {
  const entry = journalEntry(1, { type: 'choice.made', choiceKind: 'player', chooserSeat: 1, displayRole: 'imp', grantedByOther: true, selection: { seats: [2, 3] } });
  render(<MyRolePanel room={{ ...room, viewer: 'player' }} snapshot={playerSnapshot({ unifiedActions: true,
    myRole: { roleId: 'Imp', faction: 'evil' }, myAction: undefined, actionHistory: [], journal: [entry],
  })} send={() => true} begin={() => {}} now={0} />);
  const card = screen.getByRole('tabpanel');
  expect(card.textContent).toContain('你本次提交的选择是');
  expect(card.textContent).not.toMatch(/理发师|杀害|击杀|已生效/);
});
