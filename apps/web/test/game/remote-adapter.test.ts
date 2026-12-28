// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createElement, useSyncExternalStore } from 'react';
import { DecisionsPanel } from '../../src/features/game/panels/DecisionsPanel';
import { MyRolePanel } from '../../src/features/game/panels/MyRolePanel';
import { SettingsPanel } from '../../src/features/game/preparation/SettingsPanel';
import { NightQueue } from '../../src/features/game/night/NightQueue';
import type { ActionCardDto, DecisionDto, SnapshotDto } from '@ticktale/protocol';
import type { RoomEntry } from '../../src/shared/types';
import { setup, networkSnapshot } from '../fixtures/snapshots';
import { mockDialogMethods } from '../fixtures/dialog';
import type { JournalEntry } from '@ticktale/core';
import { gameInformationSchema } from '@ticktale/core';
import { liveDraftSchema } from '@ticktale/protocol';
import { journalEntry } from '../fixtures/journal';
import { personalJournalEntries, renderJournalEntry } from '../../src/features/game/journal/journalRendering';
import { isStoryteller } from '../../src/features/game/model';
import { ToastViewport } from '../../src/shared/ui/ToastViewport';
import { clearToasts } from '../../src/shared/ui/useToast';
import { http } from '../../src/shared/network';

const transport = vi.hoisted(() => ({ request: vi.fn(), dispose: vi.fn(), receive: (_: SnapshotDto) => {}, status: (_: 'connecting'|'connected'|'disconnected') => {}, error: (_message: string, _kind?: 'operation') => {}, removed:(_reason: 'kicked'|'closed')=>{} }));
vi.mock('../../src/shared/network', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/shared/network')>(),
  http: vi.fn(),
  Connection: class {
  constructor(_room: string, receive: typeof transport.receive, status: typeof transport.status, error: typeof transport.error, removed:(reason:'kicked'|'closed')=>void) { transport.receive = receive; transport.status = status; transport.error = error; transport.removed=removed; }
  request = transport.request;
  dispose = transport.dispose;
} }));
import { createRemoteAdapter } from '../../src/features/game/adapter/createRemoteAdapter';
import { GameRoom } from '../../src/features/game/GameRoom';
afterEach(() => { cleanup(); clearToasts(); vi.unstubAllGlobals(); });

it('action cards preserve three selections in one action and submit by card decision identity', async () => {
  const adapter = start(true);
  const data = live([{ id: 'second-choice', kind: 'choose', type: 'choosePlayer', ownerSeat: 1, actorSeat: 1, candidates: [2, 3], min: 1, max: 1, roles: [], pairs: [] }], true);
  const card = (index: number): ActionCardDto => ({ viewer: 'player', cardId: `choice-${index}`, actionId: 'visible-action', groupId: 'visible-group', stepIndex: index, eventId: `j${index}`, phaseKey: 'N1', displayRoleId: 'washerwoman', actorSeat: 1, revision: 1, canSubmit: false, family: 'target', stage: 'accepted', choiceOperation: 'kill', choiceIndex: index, choiceTotal: 4, content: { type: 'selection', seats: [index + 1], roles: [] } });
  data.game!.actionCards = [card(1), card(2), card(3), { ...card(4), cardId: 'current-card', stage: 'editing', canSubmit: true, decisionId: 'second-choice', content: { type: 'selection', seats: [], roles: [] } }];
  transport.receive(data);
  expect(adapter.getSnapshot().actionHistory?.map(action => action.targets)).toEqual([['2'], ['3'], ['4']]);
  expect(adapter.getSnapshot().myAction).toMatchObject({ choiceOperation: 'kill', choiceIndex: 4, choiceTotal: 4 });
  expect(adapter.getSnapshot().actionHistory?.map(action => action.choiceIndex)).toEqual([1, 2, 3]);
  await adapter.dispatch({ type: 'submitAction', actionId: 'current-card', ids: ['3'] });
  expect(transport.request).toHaveBeenCalledWith({ type: 'decision.answer', payload: { roomId: room.id, decisionId: 'second-choice', answer: [3] } });
  adapter.dispose?.();
});

it('carries required seats into action cards and sends only a complete ordered player selection', async () => {
  const adapter = start(true);
  const data = live([{ id: 'trio', kind: 'choose', type: 'choosePlayer', ownerSeat: 1, roleId: 'alhadikhia',
    candidates: [1, 2, 3, 4, 5], min: 3, max: 3, requiredSeats: [4], roles: [], pairs: [] }], true);
  data.game!.actionCards = [{ viewer: 'player', cardId: 'trio-card', actionId: 'action', groupId: 'group', stepIndex: 0,
    phaseKey: 'N2', actorSeat: 1, displayRoleId: 'alhadikhia', revision: 0, canSubmit: true, decisionId: 'trio',
    family: 'target', stage: 'editing', content: { type: 'selection', seats: [], roles: [] } }];
  transport.receive(data);
  expect(adapter.getSnapshot().myAction?.decision?.requiredSeats).toEqual([4]);
  const submit = (ids: string[]) => adapter.dispatch({ type: 'submitAction', actionId: 'trio-card', ids });
  expect(() => submit(['1', '2', '3'])).toThrow('必须选中4号');
  expect(transport.request).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'decision.answer' }));
  await submit(['3', '4', '1']);
  expect(transport.request).toHaveBeenCalledWith({ type: 'decision.answer', payload: { roomId: room.id, decisionId: 'trio', answer: [3, 4, 1] } });
  adapter.dispose?.();
});

it('action cards wait for an accepted receipt and use only the safe phase completion marker', async () => {
  const adapter = start(true);
  const data = live([{ id: 'pick', kind: 'choose', type: 'choosePlayer', ownerSeat: 1, actorSeat: 1, candidates: [2], min: 1, max: 1, roles: [], pairs: [] }], true);
  const card: ActionCardDto = { viewer: 'player', cardId: 'card', actionId: 'visible-action', groupId: 'visible-group', stepIndex: 0, phaseKey: 'N1', actorSeat: 1, displayRoleId: 'washerwoman', revision: 0, canSubmit: true, decisionId: 'pick', family: 'target', stage: 'editing', content: { type: 'selection', seats: [], roles: [] } };
  data.game!.actionCards = [card]; transport.receive(data);
  let acknowledge!: (value: { accepted: true }) => void;
  transport.request.mockReturnValueOnce(new Promise(resolve => { acknowledge = resolve; }));
  const pending = adapter.dispatch({ type: 'submitAction', actionId: 'card', ids: ['2'] });
  expect(adapter.getSnapshot().myAction?.cardStage).toBe('submitting');
  acknowledge({ accepted: true }); await pending;
  expect(adapter.getSnapshot().myAction?.cardStage).toBe('accepted');
  data.game!.decisions = []; data.game!.actionCards = [{ ...card, decisionId: undefined, canSubmit: false, stage: 'accepted', content: { type: 'selection', seats: [2], roles: [] } }];
  transport.receive(data); expect(adapter.getSnapshot().myAction?.cardStage).toBe('accepted');
  data.game!.phaseCompletions = [{ phaseKey: 'N1', publicationId: 'public-night-1', completedAt: 1000 }];
  transport.receive({ ...data }); expect(adapter.getSnapshot().myAction?.cardStage).toBe('completed');
  data.game!.actionCards = [{ ...data.game!.actionCards[0]!, stage: 'delivered', content: { type: 'information', message: { type: 'evilNeighborCount', count: 0 } } }];
  transport.receive({ ...data }); expect(adapter.getSnapshot().myAction?.cardStage).toBe('delivered');
  adapter.dispose?.();
});
it('action cards project all eleven added information messages without inferring their sources', () => {
  const messages: import('@ticktale/core').GameInformation[] = [
    {type:'noblePlayers',players:[{seat:2},{seat:3},{seat:4}]},{type:'stewardPlayer',player:{seat:2}},{type:'knightPlayers',players:[{seat:2},{seat:3}]},
    {type:'shugenjaDirection',direction:'clockwise'},{type:'generalAdvantage',advantage:'neither'},{type:'highPriestessPlayer',player:{seat:2}},
    {type:'nightwatchmanKnown',player:{seat:3}},{type:'fishermanAdvice',advice:'请讨论票型。'},{type:'kingRole',role:'empath'},{type:'kingKnown',player:{seat:2}},{type:'choirboyDemon',player:{seat:4}},
  ];
  const adapter=start(true);const data=live([],true);
  data.game!.actionCards=messages.map((message,index)=>({viewer:'player',cardId:`info-${index}`,actionId:`visible-${index}`,groupId:'N1',stepIndex:index,phaseKey:'N1',actorSeat:1,revision:0,canSubmit:false,family:'result',stage:'delivered',content:{type:'information',message}}));
  transport.receive(data);
  const projected=adapter.getSnapshot().actionHistory!;
  expect(projected.map(action=>action.information?.messageType)).toEqual(messages.map(message=>message.type));
  expect(projected[3]!.information?.value).toBe('clockwise');expect(projected[4]!.information?.value).toBe('neither');
  expect(projected[6]!.information?.sourceLabel).toBe('收到的信息');expect(projected[9]!.information?.sourceRoleId).toBe('');
  adapter.dispose?.();
});

it.each([
  [{type:'privateVisit',key:'artist',text:'2号是恶魔吗？',intentId:'visit-a'},{type:'privateVisit',request:{type:'artist',question:'2号是恶魔吗？'},intentId:'visit-a'}],
  [{type:'privateVisit',key:'savant',intentId:'visit-s'},{type:'privateVisit',request:{type:'savant'},intentId:'visit-s'}],
  [{type:'privateVisit',key:'fisherman',intentId:'visit-f'},{type:'privateVisit',request:{type:'fisherman'},intentId:'visit-f'}],
  [{type:'klutzClaim',id:'2',intentId:'klutz-a'},{type:'publicClaim',claim:{type:'custom',tag:'klutz',text:'2'},intentId:'klutz-a'}],
  [{type:'jugglerClaim',ids:['2','3'],roleIds:['Imp','Poisoner'],intentId:'juggle-a'},{type:'publicClaim',claim:{type:'roleGuess',guesses:[{target:2,role:'imp'},{target:3,role:'poisoner'}]},intentId:'juggle-a'}],
] as const)('maps Sects player action through the authenticated game command: %j',async(command,expected)=>{
  const adapter=start(true);const data=live([],true);data.game!.phase='day';data.game!.busy=false;transport.receive(data);
  await adapter.dispatch(command.type === 'jugglerClaim' ? { ...command, ids: [...command.ids], roleIds: [...command.roleIds] } : command);
  expect(transport.request).toHaveBeenCalledWith({type:'game.command',payload:{roomId:room.id,command:expected}});
  adapter.dispose?.();
});

it('maps No Dashii to the local Noddashii catalogue icon when the remote catalogue lacks a row',()=>{
  const adapter=start(true);const data=live([],true);data.game!.self!.role='no-dashii';transport.receive(data);
  expect(adapter.getSnapshot().myRole?.roleId).toBe('Nodashii');adapter.dispose?.();
});

const room: RoomEntry = { id:'remote-room',title:'真实房间',viewer:'storyteller',mode:'created',profile:{id:'host',username:'host',displayName:'说书人',email:'',createdAt:1} };
const roles = ['washerwoman','librarian','investigator','poisoner','imp'].map(id=>({id,name:id,icon:id[0]!.toUpperCase()+id.slice(1),team:id==='imp'?'demon':id==='poisoner'?'minion':'townsfolk',enabled:true}));
function live(decisions: Partial<DecisionDto>[] = [], player = false): SnapshotDto {
  return {
    room:{id:room.id,title:room.title,status:'playing',hostId:'host',storyteller: { kind: 'human', accountId: 'host' },seatCount:5,memberLimit:12,version:1,createdAt:1,updatedAt:1,spectatorVisibility:'public',members:[{accountId:'host',displayName:'说书人',seat:null,joinedAt:1},...roles.map((_role,i)=>({accountId:`p${i+1}`,displayName:`玩家${i+1}`,seat:i+1,joinedAt:1}))]},
    roles,serverTime:1000,setup,configuration:{...setup,rolePresets:[],pendingChoices:[]},personas:[],
    game:{actions:[],id:'game',lifecycle:'running',busy:true,phase:'night',dayNumber:0,players:roles.map((role,i)=>({seat:i+1,alive:true,...(!player?{role:role.id,alignment:i<3?'good':'evil'}:{})})),...(player?{self:{seat:1,role:'washerwoman',alignment:'good'}}:{}),journalHead:0,journalEpoch:player?'game:seat1':'game:truth',decisions:decisions.map(decision=>({id:'d1',kind:'storyteller',type:'pairInformation',prompt:'组合信息',canAnswer:true,candidates:[2,3,4],roles:['librarian','investigator'],min:1,max:1,pairs:[{first:2,second:4,roles:['librarian']},{first:3,second:4,roles:['investigator']}],allowNone:false,actorSeat:1,roleId:'washerwoman',...decision})),voting:null,nominations:[],pendingExecution:null,executionResolved:false,verdict:null},
  } as SnapshotDto;
}
beforeEach(()=>{sessionStorage.clear();transport.request.mockReset().mockResolvedValue({accepted:true});transport.dispose.mockReset();});
function start(player=false) {
  const adapter=createRemoteAdapter(player?{...room,viewer:'player',profile:{...room.profile,id:'p1'}}:room);
  adapter.subscribe(()=>{});
  transport.status('connected');
  return adapter;
}

it('retains a protected nomination without manufacturing a zero vote result', () => {
  const adapter = start(true); const data = live([], true);
  data.game!.phase = 'day'; data.game!.tallyConcealed = true; data.game!.pendingExecution = null;
  data.game!.nominations = [{nominator: 1, nominee: 2, visibility: 'blind', tallyConcealed: true}];
  transport.receive(data);
  expect(adapter.getSnapshot().nominated).toEqual(['2']);
  expect(adapter.getSnapshot().voteResults).toEqual([]);
  expect(adapter.getSnapshot().candidateId).toBeNull();
  adapter.dispose?.();
});

it.each([false, true])('keeps the preplanned first-night queue without setup receipts and with two recognition cards (system=%s)', async system => {
  const adapter = start();
  const sourceRole = system ? 'system-evil-information' : 'imp';
  const minionActor = system ? 4 : 5;
  const reference = { audience: 'minions', demon: { seat: 5 }, minions: [{ seat: 4 }] };
  const data = live([{ id: 'recognize-minions', type: 'recognition', actorSeat: minionActor, roleId: sourceRole, reference,
    presentation: { actionId: 'recognition-action', groupId: 'minions-slot', stepIndex: 0 } }]);
  data.game!.actions = [
    { id: 'minions-slot', night: 1, actorSeat: minionActor, roleId: sourceRole, state: 'running', targets: [], roleTargets: [], setup: { kind: 'minionRecognition', recipientSeats: [4] } },
    { id: 'demon-slot', night: 1, actorSeat: 5, roleId: sourceRole, state: 'queued', targets: [], roleTargets: [], setup: { kind: 'demonRecognition', recipientSeats: [5] } },
    { id: 'bluffs-slot', night: 1, actorSeat: 5, roleId: sourceRole, state: 'queued', targets: [], roleTargets: [], setup: { kind: 'demonBluffs', recipientSeats: [5] } },
    { id: 'washerwoman-slot', night: 1, actorSeat: 1, roleId: 'washerwoman', state: 'queued', targets: [], roleTargets: [] },
  ];
  const identity = (seat: number, role: string): ActionCardDto => ({ viewer: 'storyteller', cardId: `initial-${seat}`, actionId: `initial-${seat}`,
    groupId: `initial-${seat}`, stepIndex: 0, phaseKey: 'N1', revision: 1, canSubmit: false, family: 'result', stage: 'delivered',
    content: { type: 'information', message: { type: 'identity', role, alignment: seat === 5 ? 'evil' : 'good' } },
    storytellerDetails: { questionType: 'initialIdentity', recipientSeat: seat } });
  const recognition: ActionCardDto = { viewer: 'storyteller', cardId: 'recognition-card', actionId: 'recognition-action',
    groupId: 'minions-slot', stepIndex: 0, phaseKey: 'N1', displayRoleId: system ? undefined : 'imp', actorSeat: minionActor, revision: 0, family: 'target',
    stage: 'editing', canSubmit: true, decisionId: 'recognize-minions', content: { type: 'selection', seats: [], roles: [] },
    storytellerDetails: { sourceSeat: minionActor, sourceRoleId: system ? undefined : 'imp', questionKind: 'storyteller', questionType: 'recognition' } };
  data.game!.actions.push({ id: 'internal-drunk', night: 1, actorSeat: 2, roleId: 'drunk', state: 'completed', targets: [], roleTargets: [] });
  const internalDrunk: ActionCardDto = { ...recognition, cardId: 'internal-drunk-card', actionId: 'drunk-action', groupId: 'internal-drunk', displayRoleId: 'drunk',
    actorSeat: 2, decisionId: undefined, canSubmit: false, stage: 'settled', content: { type: 'status', key: 'history.settled' }, storytellerDetails: { sourceSeat: 2, sourceRoleId: 'drunk' } };
  data.game!.actionCards = [identity(1, 'washerwoman'), identity(5, 'imp'), recognition, internalDrunk];
  transport.receive(data);
  const snapshot = adapter.getSnapshot();
  if (!isStoryteller(snapshot)) throw new Error('Expected storyteller');
  expect(snapshot.queue.map(item => item.roleId)).toEqual(['__minions', '__demon', '__bluffs', 'Washerwoman']);
  const props = { room, snapshot, send: (command: Parameters<typeof adapter.dispatch>[0]) => { void adapter.dispatch(command); return true; }, begin: () => {}, now: 0, confirm: () => {} };
  const view = render(createElement(DecisionsPanel, props));
  expect(screen.getAllByRole('tab').map(tab => tab.getAttribute('aria-label'))).toEqual(['邪恶互认', '小恶魔', '洗衣妇', '黎明结算']);
  expect(screen.getByLabelText('当前步骤与总步骤').textContent).toBe('1 / 2');
  fireEvent.click(screen.getByRole('tab', { name: '洗衣妇' }));
  expect(screen.getByRole('tabpanel').querySelector('.action-shell__waiting')?.textContent).toBe('洗衣妇尚未开始。');
  expect(within(screen.getByRole('tabpanel')).queryByRole('button', { name: '确认发送' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /回到当前行动/ }));
  fireEvent.click(within(screen.getByRole('tabpanel')).getByRole('button', { name: '确认发送' }));
  await vi.waitFor(() => expect(transport.request).toHaveBeenCalledWith({ type: 'decision.answer', payload: { roomId: room.id, decisionId: 'recognize-minions', answer: true } }));

  data.game!.decisions = [{ ...data.game!.decisions[0]!, id: 'recognize-demon', actorSeat: 5, reference: { ...reference, audience: 'demon' },
    presentation: { actionId: 'demon-recognition-action', groupId: 'demon-slot', stepIndex: 0 } }];
  data.game!.actions[0] = { ...data.game!.actions[0]!, state: 'completed' };
  data.game!.actions[1] = { ...data.game!.actions[1]!, state: 'running' };
  data.game!.actionCards = [identity(1, 'washerwoman'), identity(5, 'imp'), internalDrunk,
    { ...recognition, decisionId: undefined, canSubmit: false, stage: 'settled' },
    { ...recognition, cardId: 'minion-delivery', decisionId: undefined, canSubmit: false, stage: 'delivered', content: { type: 'information', message: { type: 'evilRecognition', demon: { seat: 5 }, minions: [{ seat: 4 }] } }, storytellerDetails: { recipientSeat: 4 } },
    { ...recognition, actorSeat: 5, storytellerDetails: { ...recognition.storytellerDetails, sourceSeat: 5 }, cardId: 'demon-recognition-card', actionId: 'demon-recognition-action', groupId: 'demon-slot', decisionId: 'recognize-demon' }];
  transport.receive(data);
  view.rerender(createElement(DecisionsPanel, { ...props, snapshot: adapter.getSnapshot() }));
  expect(screen.getAllByRole('tab')).toHaveLength(4);
  expect(screen.getByLabelText('当前步骤与总步骤').textContent).toBe('2 / 2');
  expect(screen.getByRole('tab', { name: '洗衣妇' })).toBeTruthy();
  expect(screen.queryByRole('tab', { name: '身份信息确认' })).toBeNull();
  expect(screen.queryByRole('tab', { name: '酒鬼' })).toBeNull();
  view.rerender(createElement(DecisionsPanel, { ...props, snapshot: { ...snapshot, phase: 'setup', rolesDealt: true, queue: [] } }));
  expect(screen.queryByRole('heading', { name: '身份信息确认' })).toBeNull();
  expect(screen.getByRole('heading', { name: '角色已分发' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '进入首夜' })).toBeTruthy();
  expect(screen.queryByRole('tab')).toBeNull();
  adapter.dispose?.();
});

it.each([
  { roleId: 'mezepheles', label: '秘密词', maxLength: 200, multiline: false, submitLabel: '告知灵言师' },
  { roleId: 'yaggababble', label: '秘密短语', maxLength: 1000, multiline: true, submitLabel: '告知牙噶巴卜' },
])('sends the bounded $roleId text as a plain string and keeps the draft after rejection', async ({ roleId, ...textInput }) => {
  const adapter = start();
  const data = live([{ type: 'textInput', textInput, roleId, prompt: '请设置秘密内容。', candidates: [], pairs: [], roles: [] }]);
  data.game!.actionCards = [{ viewer: 'storyteller', cardId: 'edit-text', actionId: 'a1', groupId: 'a1', stepIndex: 1,
    phaseKey: 'N1', displayRoleId: roleId, actorSeat: 1, revision: 0, canSubmit: true, decisionId: 'd1',
    family: 'editor', stage: 'editing', content: { type: 'selection', seats: [], roles: [] }, storytellerDetails: {} }];
  transport.receive(data);
  let pending: ReturnType<typeof adapter.dispatch>;
  const panel = () => createElement(DecisionsPanel, { room, snapshot: adapter.getSnapshot(), begin: () => {}, now: 0,
    confirm: () => {}, send: command => { pending = adapter.dispatch(command); return true; } });
  const view = render(panel());
  const field = screen.getByRole<HTMLInputElement | HTMLTextAreaElement>('textbox', { name: textInput.label });
  const button = () => screen.getByRole<HTMLButtonElement>('button', { name: textInput.submitLabel });
  expect(field.tagName).toBe(textInput.multiline ? 'TEXTAREA' : 'INPUT');
  expect(field.maxLength).toBe(textInput.maxLength);
  for (const value of ['  ', '字'.repeat(textInput.maxLength + 1)]) {
    fireEvent.change(field, { target: { value } });
    expect(button().disabled).toBe(true);
  }
  const value = '字'.repeat(textInput.maxLength - 2);
  fireEvent.change(field, { target: { value: ` ${value} ` } });
  transport.request.mockRejectedValueOnce(new Error('请重试'));
  fireEvent.click(button());
  await expect(pending!).rejects.toThrow('请重试');
  view.rerender(panel());
  expect(field.value).toBe(` ${value} `);
  fireEvent.click(button());
  await pending!;
  expect(transport.request).toHaveBeenCalledTimes(2);
  expect(transport.request).toHaveBeenLastCalledWith({ type: 'decision.answer', payload: { roomId: room.id, decisionId: 'd1', answer: value } });
  adapter.dispose?.();
});

it('keeps a rejected command out of persistent connection errors and unlocks failed submissions', async () => {
  const adapter = start();
  transport.receive(live());
  transport.request.mockRejectedValueOnce(new Error('操作暂时失败'));
  await expect(adapter.dispatch({ type: 'night' })).rejects.toThrow('操作暂时失败');
  expect(adapter.getSnapshot().network.error).toBeUndefined();
  expect(adapter.getSnapshot().network.commandFailure).toBe(1);
  adapter.dispose?.();
});

it('announces an accepted operation failure once while retaining unrelated connection errors', () => {
  const adapter = start();
  transport.receive(live());
  render(createElement(ToastViewport));
  act(() => transport.error('连接数据异常'));
  expect(adapter.getSnapshot().network.error).toBe('连接数据异常');
  act(() => transport.error('首夜无法完成', 'operation'));
  expect(screen.getByText('首夜无法完成').closest('.toast')).toBeTruthy();
  expect(adapter.getSnapshot().network.error).toBe('连接数据异常');
  expect(adapter.getSnapshot().network.commandFailure).toBe(1);
  adapter.dispose?.();
});

it('projects engine resolution separately from the transport write state', () => {
  const adapter = start();
  const snapshot = live();
  transport.receive(snapshot);
  expect(adapter.getSnapshot().resolving).toBe(true);
  expect(adapter.getSnapshot().network.busy).toBe(false);
  snapshot.game!.busy = false;
  transport.receive({ ...snapshot });
  expect(adapter.getSnapshot().resolving).toBe(false);
  adapter.dispose?.();
});

it('projects server-marked AI membership independently of seat, nickname or disconnection', () => {
  const next = live([], true);
  next.room.members[1]!.displayName = 'AI 玩家1';
  next.room.members[2]!.displayName = '普通昵称';
  next.room.members[2]!.ai = true;
  next.room.members[2]!.personaId = 'pink-elf';
  next.room.members[2]!.aiAvatarId = 7;
  const adapter = start(true);
  transport.receive(next);
  transport.status('disconnected');
  expect(adapter.getSnapshot().roomMembers?.find(member => member.id === 'p1')?.aiControlled).not.toBe(true);
  expect(adapter.getSnapshot().roomMembers?.find(member => member.id === 'p2')?.aiControlled).toBe(true);
  expect(adapter.getSnapshot().roomMembers?.find(member => member.id === 'p2')?.avatar).toBe('/persona-avatar/7.jpg');
  expect(adapter.getSnapshot().seats.find(seat => seat.number === 2)?.avatar).toBe('/persona-avatar/7.jpg');
  next.room.members[2]!.personaId = 'old-letter';
  next.room.version += 1;
  transport.receive({ ...next });
  expect(adapter.getSnapshot().seats.find(seat => seat.number === 2)?.avatar).toBe('/persona-avatar/7.jpg');
  next.room.members[2]!.aiAvatarId = undefined;
  next.room.version += 1;
  transport.receive({ ...next });
  expect(adapter.getSnapshot().seats.find(seat => seat.number === 2)?.avatar).toBeUndefined();
  adapter.dispose?.();
});

it('throttles ordinary public typing without blocking chat or exposing failed activity as a game error', async () => {
  let time = 0;
  const adapter = createRemoteAdapter(room, () => {}, { now: () => time });
  adapter.subscribe(() => {}); transport.status('connected');
  const next = live();
  transport.receive(next);
  adapter.chat!.noteTyping!();
  expect(transport.request).not.toHaveBeenCalled();
  next.room.members[2]!.ai = true;
  transport.receive(next);
  const signal = { type: 'chat.typing', payload: { roomId: room.id } };
  transport.request.mockRejectedValueOnce(new Error('activity dropped'));
  adapter.chat!.noteTyping!();
  expect(adapter.getSnapshot().network.busy).toBe(false);
  time = 2999; adapter.chat!.noteTyping!();
  await Promise.resolve();
  expect(adapter.getSnapshot().network.error).toBeUndefined();
  expect(transport.request.mock.calls).toEqual([[signal]]);
  await adapter.chat!.send(null, '我在听');
  time = 3000; adapter.chat!.noteTyping!();
  expect(transport.request.mock.calls.filter(([request]) => request.type === 'chat.typing')).toHaveLength(2);
  next.room.status = 'finished'; transport.receive(next);
  time += 3000; adapter.chat!.noteTyping!();
  next.room.status = 'playing'; transport.receive(next); transport.status('disconnected');
  adapter.chat!.noteTyping!();
  expect(transport.request.mock.calls.filter(([request]) => request.type === 'chat.typing')).toHaveLength(2);
  adapter.dispose?.();
});

it('throttles private typing per AI peer independently of the public channel', () => {
  const adapter = createRemoteAdapter(room, () => {}, { now: () => 1000 });
  adapter.subscribe(() => {}); transport.status('connected');
  const next = live();
  const peer = next.room.members[2]!;
  peer.ai = true;
  transport.receive(next);
  adapter.chat!.noteTyping!();
  adapter.chat!.noteTyping!(peer.accountId);
  adapter.chat!.noteTyping!(peer.accountId);
  adapter.chat!.noteTyping!('unknown');
  expect(transport.request.mock.calls.map(([request]) => request.payload)).toEqual([
    { roomId: room.id }, { roomId: room.id, channel: 'direct', peerAccountId: peer.accountId },
  ]);
  adapter.dispose?.();
});

it('manages arbitrary AI seats from the ordinary room roster using preparation authority', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
  const adapter = createRemoteAdapter(room);
  render(createElement(GameRoom, { room, adapterFactory: () => adapter, onLeave() {}, onProfile() {} }));
  act(() => transport.status('connected'));
  const next = live();
  next.game = null;
  next.room.status = 'lobby';
  next.room.hostId = 'p1';
  next.room.members = next.room.members.slice(0, 3);
  next.room.members[2]!.ai = true;
  act(() => transport.receive(next));
  fireEvent.click(screen.getByRole('tab', { name: '房间管理' }));
  const bot = within(screen.getByText('玩家2').closest('li')!);
  expect(bot.getByText('AI')).toBeTruthy();
  for (const name of ['个人主页', '转让房主', '转让说书人', '移出座位']) expect(bot.queryByRole('button', { name })).toBeNull();
  expect(screen.queryByRole('button', { name: '将玩家1移出房间' })).toBeNull();
  await screen.findByRole('button', { name: '用 AI 填满空座位' });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '用 AI 填满空座位' })));
  expect(transport.request).toHaveBeenLastCalledWith({ type: 'room.fillAiSeats', payload: { roomId: room.id } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '清除全部 AI' })));
  expect(transport.request).toHaveBeenLastCalledWith({ type: 'room.clearAiSeats', payload: { roomId: room.id } });
  fireEvent.click(screen.getByRole('button', { name: '选择空座位添加 AI' }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '4号，空座位' })));
  expect(transport.request).toHaveBeenLastCalledWith({ type: 'room.addAiAtSeat', payload: { roomId: room.id, seat: 4 } });
  await act(async () => { await adapter.dispatch({ type: 'setAiPersona', id: 'p2', text: 'pink-elf' }); });
  expect(transport.request).toHaveBeenLastCalledWith({ type: 'room.setAiPersona', payload: { roomId: room.id, memberId: 'p2', personaId: 'pink-elf' } });
  expect(screen.getByRole('tabpanel', { name: '房间管理' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /移除 AI.*玩家2/ }));
  await act(async () => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认' })));
  expect(transport.request).toHaveBeenLastCalledWith({ type: 'room.kick', payload: { roomId: room.id, targetId: 'p2' } });
  next.room.storyteller = { kind: 'ai' }; next.configuration = undefined;
  act(() => transport.receive(next));
  expect(screen.queryByRole('button', { name: '用 AI 填满空座位' })).toBeNull();
  expect(screen.queryByRole('button', { name: /移除 AI/ })).toBeNull();
  expect(() => adapter.dispatch({ type: 'addAiAtSeat', id: '4' })).toThrow();
  vi.restoreAllMocks();
});

it('sends a simulation hand after the nominal vote deadline without settling the seat', async () => {
  const adapter = start(true);
  const next = live([], true);
  next.game = { ...next.game!, manualProgression: true, phase: 'day', dayStage: 'vote', voting: {
    id: 'vote', nominator: 2, nominee: 3, order: [1, 2, 3, 4, 5], cursor: 0, deadline: 1, threshold: 3,
    ballots: [1, 2, 3, 4, 5].map(seat => ({ seat, raised: false })),
  } };
  transport.receive(next);
  expect(adapter.getSnapshot().manualProgression).toBe(true);
  expect(adapter.getSnapshot().deadline).toBeUndefined();
  await adapter.dispatch({ type: 'vote', yes: true });
  expect(transport.request).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'vote.set', payload: { roomId: room.id, voteId: 'vote', raised: true, useDeadVote: false } }));
  expect(adapter.getSnapshot().nomination?.cursor).toBe(0);
  adapter.dispose?.();
});

function receiveResult(gameId: string, serverTime: number) {
  const next = live();
  next.room.status = 'finished';
  next.serverTime = serverTime;
  next.game = { ...next.game!, id: gameId, journalEpoch: gameId + ':truth', lifecycle: 'ended', busy: false,
    verdict: { winner: 'good', reason: 'all-demons-dead' } };
  act(() => transport.receive(next));
}

function openResultRoom(now?: () => number) {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
  const view = render(createElement(GameRoom, { room, now, onLeave() {}, onProfile() {} }));
  act(() => transport.status('connected'));
  return view;
}

it('keeps an acknowledged settlement closed across snapshots and re-entry, then announces the next game', () => {
  const view = openResultRoom();
  receiveResult('first-game', 1000);
  fireEvent.click(screen.getByRole('button', { name: '查看结算' }));
  expect(screen.getByRole('tabpanel', { name: '本局结算' })).toBeTruthy();
  receiveResult('first-game', 2000);
  expect(screen.queryByRole('dialog', { name: '终局揭晓' })).toBeNull();

  view.unmount();
  openResultRoom();
  receiveResult('first-game', 3000);
  expect(screen.queryByRole('dialog', { name: '终局揭晓' })).toBeNull();
  expect(screen.getByRole('tabpanel', { name: '本局结算' })).toBeTruthy();
  receiveResult('next-game', 3000);
  expect(screen.getByRole('dialog', { name: '终局揭晓' })).toBeTruthy();
});

it('opens settlement after 30 seconds despite repeated snapshots for the same game', () => {
  vi.useFakeTimers();
  try {
    openResultRoom(() => Date.now());
    receiveResult('settled-game', 1000);
    act(() => vi.advanceTimersByTime(20000));
    receiveResult('settled-game', 21000);
    act(() => vi.advanceTimersByTime(9999));
    expect(screen.getByRole('dialog', { name: '终局揭晓' })).toBeTruthy();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByRole('dialog', { name: '终局揭晓' })).toBeNull();
    expect(screen.getByRole('tabpanel', { name: '本局结算' })).toBeTruthy();
    receiveResult('settled-game', 32000);
    expect(screen.queryByRole('dialog', { name: '终局揭晓' })).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it('keeps the room workspace hidden until the first snapshot, then shows the human-hosted lobby', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const adapter = createRemoteAdapter({ ...room, viewer: 'spectator' });
  render(createElement(GameRoom, { room: { ...room, viewer: 'spectator' }, adapterFactory: () => adapter, onLeave() {}, onProfile() {} }));
  expect(screen.queryByRole('region', { name: '对局静态展示' })).toBeNull();
  expect(screen.queryByRole('status')).toBeNull();
  expect(await screen.findByRole('status', { name: '正在加载房间' })).toBeTruthy();
  act(() => transport.status('connected'));
  expect(screen.queryByRole('region', { name: '对局静态展示' })).toBeNull();
  const snapshot = live();
  snapshot.game = null;
  snapshot.room.status = 'lobby';
  act(() => transport.receive(snapshot));
  expect(screen.getByRole('region', { name: '对局静态展示' })).toBeTruthy();
});

it('keeps an initial disconnected room in recovery instead of showing a fake workspace', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const adapter = createRemoteAdapter(room);
  render(createElement(GameRoom, { room, adapterFactory: () => adapter, onLeave() {}, onProfile() {} }));
  act(() => transport.status('disconnected'));
  expect(screen.queryByRole('region', { name: '对局静态展示' })).toBeNull();
  expect(await screen.findByRole('status', { name: '正在重新连接' })).toBeTruthy();
});

it('lets the host choose AI hosting and start as a player without submitting a role configuration', async () => {
  const adapter = start();
  const pending = live();
  pending.game = null;
  pending.room.status = 'lobby';
  transport.receive(pending);
  expect(adapter.getSnapshot()).toMatchObject({ storytellerKind: 'human', isRoomHost: true });
  await adapter.dispatch({ type: 'chooseStoryteller', key: 'ai' });
  expect(transport.request).toHaveBeenLastCalledWith({ type: 'room.chooseStoryteller', payload: { roomId: room.id, kind: 'ai' } });
  const chosen = { ...pending, configuration: undefined, room: { ...pending.room, storyteller: { kind: 'ai' as const }, members: [{ accountId: 'host', displayName: '房主', seat: 1, joinedAt: 1 }] } };
  transport.receive(chosen);
  expect(adapter.getSnapshot()).toMatchObject({ viewer: 'player', selfSeatId: '1', storytellerKind: 'ai' });
  expect(adapter.getSnapshot()).not.toHaveProperty('secretSeats');
  expect(() => adapter.dispatch({ type: 'preset', id: '1', text: 'Imp' })).toThrow('说书人');
  await adapter.dispatch({ type: 'distribute' });
  expect(transport.request).toHaveBeenLastCalledWith({ type: 'game.start', payload: { roomId: room.id } });
  adapter.dispose?.();
});
function action(adapter: ReturnType<typeof start>) { const snapshot=adapter.getSnapshot(); return isStoryteller(snapshot)?snapshot.queue.find(item=>item.status==='active')!:snapshot.myAction!; }

it('lets the host hand storyteller authority to a member, AI, and take it back during preparation', async () => {
  const adapter = start();
  const pending = live();
  pending.game = null;
  pending.room.status = 'lobby';
  pending.configuration = undefined;
  pending.room.storyteller = { kind: 'human', accountId: 'host' };
  pending.room.members = [
    { accountId: 'host', displayName: '房主', seat: null, joinedAt: 1 },
    { accountId: 'p1', displayName: '玩家1', seat: 1, joinedAt: 1 },
  ];
  transport.receive(pending);
  await adapter.dispatch({ type: 'transferStoryteller', id: 'p1' });
  expect(transport.request).toHaveBeenLastCalledWith({ type: 'room.transferStoryteller', payload: { roomId: room.id, targetId: 'p1' } });
  await adapter.dispatch({ type: 'chooseStoryteller', key: 'ai' });
  expect(transport.request).toHaveBeenLastCalledWith({ type: 'room.chooseStoryteller', payload: { roomId: room.id, kind: 'ai' } });
  await adapter.dispatch({ type: 'chooseStoryteller', key: 'human' });
  expect(transport.request).toHaveBeenLastCalledWith({ type: 'room.chooseStoryteller', payload: { roomId: room.id, kind: 'human' } });
  transport.receive({ ...pending, game: live().game });
  expect(() => adapter.dispatch({ type: 'transferStoryteller', id: 'p1' })).toThrow('对局开始后不能更换说书人');
  adapter.dispose?.();
});

it('persists delivery delay through the public command and retains it outside private preparation', async () => {
  const adapter = start();
  const data = live();
  data.game = null;
  data.room.status = 'lobby';
  transport.receive(data);
  await adapter.dispatch({ type: 'deliveryDelay', minSeconds: 10, maxSeconds: 30 });
  expect(transport.request).toHaveBeenLastCalledWith({ type: 'room.setDeliveryDelay',
    payload: { roomId: room.id, minSeconds: 10, maxSeconds: 30 } });
  transport.receive({ ...data, setup: { ...data.setup, deliveryDelay: { minSeconds: 10, maxSeconds: 30 } } });
  expect(adapter.getSnapshot().deliveryDelay).toEqual({ minSeconds: 10, maxSeconds: 30 });
  expect(() => adapter.dispatch({ type: 'deliveryDelay', minSeconds: 30, maxSeconds: 10 })).toThrow('随机延迟');
  adapter.dispose?.();
});

it('sends speech configuration as a flattened request and projects the server value over the local storyteller draft', async () => {
  const adapter = start();
  const lobby = networkSnapshot();
  transport.receive(lobby);
  await adapter.dispatch({ type: 'time', key: 'chat', value: 120 });
  await adapter.dispatch({ type: 'aiSpeech', aiSpeech: { preset: 'relaxed', publicGap: { minSeconds: 0.5, maxSeconds: 8 } } });
  expect(transport.request).toHaveBeenLastCalledWith({ type: 'room.setAiSpeech',
    payload: { roomId: room.id, preset: 'relaxed', publicGap: { minSeconds: 0.5, maxSeconds: 8 } } });
  expect(adapter.getSnapshot().aiSpeech).toEqual({ preset: 'balanced' });
  transport.receive({ ...lobby, setup: { ...lobby.setup, aiSpeech: { preset: 'relaxed', publicGap: { minSeconds: 0.5, maxSeconds: 8 } } } });
  expect(adapter.getSnapshot().aiSpeech).toEqual({ preset: 'relaxed', publicGap: { minSeconds: 0.5, maxSeconds: 8 } });
  expect(adapter.getSnapshot().times.chat).toBe(120);
  expect(() => adapter.dispatch({ type: 'aiSpeech', aiSpeech: { preset: 'brisk', ambientGap: { minSeconds: 12, maxSeconds: 5 } } })).toThrow('发言节奏');
  transport.receive(live());
  expect(() => adapter.dispatch({ type: 'aiSpeech', aiSpeech: { preset: 'brisk' } })).toThrow('开局准备');
  adapter.dispose?.();
});

it('lets a human-hosted lobby’s non-storyteller room host edit speech rhythm through the workspace', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const lobby = networkSnapshot();
  lobby.room.storyteller = { kind: 'human', accountId: 'p1' };
  lobby.configuration = undefined;
  const adapter = start();
  transport.receive(lobby);
  render(createElement(GameRoom, { room, adapterFactory: () => adapter, onLeave() {}, onProfile() {}, active: false }));
  fireEvent.click(screen.getByRole('tab', { name: '对局设置' }));
  expect(screen.queryByRole('heading', { name: '座位与角色' })).toBeNull();
  const settings = within(screen.getByRole('region', { name: 'AI 发言节奏' }));
  fireEvent.click(settings.getByRole('radio', { name: '紧凑' }));
  fireEvent.click(settings.getByRole('button', { name: '保存' }));
  await vi.waitFor(() => expect(transport.request).toHaveBeenCalledWith({ type: 'room.setAiSpeech', payload: { roomId: room.id, preset: 'brisk' } }));
});

it('rejects changing speech even for a storyteller who is not the room host', () => {
  const adapter = start();
  const lobby = networkSnapshot();
  lobby.room.hostId = 'p1';
  transport.receive(lobby);
  expect(() => adapter.dispatch({ type: 'aiSpeech', aiSpeech: { preset: 'brisk' } })).toThrow('房主');
  expect(transport.request).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'room.setAiSpeech' }));
  adapter.dispose?.();
});

it('retries a failed AI host with one dedicated request while keeping its owner a player', async () => {
  const adapter = start();
  const data = live([], true);
  data.room.storyteller = { kind: 'ai' };
  data.room.members = [{ accountId: 'host', displayName: '房主', seat: 1, joinedAt: 1 }];
  data.configuration = undefined;
  data.game!.storytellerControl = { mode: 'automated', status: 'failed', version: 1, available: true };
  transport.receive(data);
  transport.request.mockClear();
  await adapter.dispatch({ type: 'retryStoryteller' });
  expect(transport.request).toHaveBeenCalledExactlyOnceWith({ type: 'storyteller.retry', payload: { roomId: room.id } });
  expect(adapter.getSnapshot()).toMatchObject({ viewer: 'player', storytellerKind: 'ai' });
  adapter.dispose?.();
});

function serveJournal(entries: JournalEntry[], head = entries.length) {
  transport.request.mockImplementation((request: { type: string; payload?: { afterOffset?: number; epoch?: string } }) => {
    if (request.type !== 'session.journal') return Promise.resolve({ accepted: true });
    const afterOffset = request.payload?.afterOffset ?? 0;
    return Promise.resolve({ entries: entries.slice(afterOffset), head, epoch: request.payload?.epoch ?? 'game:truth', hasMore: false });
  });
}

it('routes declaration review votes and statement retry identities to the authoritative server', async () => {
  const adapter = start(); const snapshot = live(); snapshot.game!.busy = false;
  transport.receive(snapshot);
  await adapter.dispatch({ type: 'reviewDeclaration', id: 'review-id', actorId: '2', value: 3, yes: false });
  expect(transport.request).toHaveBeenLastCalledWith({ type: 'game.command', payload: { roomId: room.id, command: { type: 'reviewDeclaration', id: 'review-id', actor: 2, day: 3, allow: false } } });
  const registration = {planId:'plan',revision:1,authorityRevision:'authority',choices:[{queryId:'query',identity:{seat:3,role:'imp',team:'demon' as const,alignment:'evil' as const}}]};
  await adapter.dispatch({ type: 'reviewDeclaration', id: 'review-id', actorId: '2', value: 3, yes: true, registration });
  expect(transport.request).toHaveBeenLastCalledWith({ type: 'game.command', payload: { roomId: room.id, command: { type: 'reviewDeclaration', id: 'review-id', actor: 2, day: 3, allow: true, registration } } });
  await adapter.dispatch({ type: 'publicClaim', text: '声明内容', intentId: 'text-retry' });
  expect(transport.request).toHaveBeenLastCalledWith({ type: 'game.command', payload: { roomId: room.id, command: { type: 'publicClaim', intentId: 'text-retry', claim: { type: 'statement', text: '声明内容' } } } });
  adapter.dispose?.();
});

it('projects owner review state and the consumed daily declaration chance across reconnect', () => {
  const adapter = start(true); const snapshot = live([], true);
  snapshot.game!.self!.usedDeclarationsToday = ['statement'];
  snapshot.game!.pendingDeclarationReview = { id: 'private-review', actor: 1, day: 1, claim: { type: 'statement', text: '等待审核' } };
  snapshot.game!.declarationReviewResult = { id: 'previous-review', actor: 1, day: 0, allowed: false };
  transport.status('disconnected'); transport.status('connected'); transport.receive(snapshot);
  expect(adapter.getSnapshot()).toMatchObject({ usedDeclarationsToday: ['statement'], pendingDeclarationReview: { id: 'private-review', claim: { text: '等待审核' } }, declarationReviewResult: { id: 'previous-review', allowed: false } });
  adapter.dispose?.();
});

it('keeps personal history limited to private receipts after reveal', async () => {
  const adapter = start(true); const snapshot = live([], true);
  snapshot.game!.lifecycle = 'ended'; snapshot.game!.busy = false; snapshot.game!.journalEpoch = 'game:revealed';
  snapshot.game!.verdict = { winner: 'good', reason: 'finished' };
  const entries = [
    journalEntry(1, { type: 'information.received', recipientSeat: 1, channel: 'ability', actualMessage: { type: 'evilNeighborCount', count: 0 } }, { actorSeat: 5 }),
    journalEntry(2, { type: 'information.received', recipientSeat: 2, displayRole: 'chef', channel: 'ability', actualMessage: { type: 'evilNeighborCount', count: 1 } }, { actorSeat: 1 }),
    journalEntry(3, { type: 'action.resolved', role: 'imp', abilityKey: 'kill', outcome: 'effective' }, { actorSeat: 3 }),
    journalEntry(4, { type: 'public.claim', seat: 1, claim: { type: 'statement', text: '发言' } }, { actorSeat: 1 }),
  ];
  transport.request.mockResolvedValue({ entries, epoch: 'game:revealed', head: entries.length, hasMore: false });
  snapshot.game!.journalHead = entries.length; transport.receive(snapshot);
  await vi.waitFor(() => expect(adapter.getSnapshot().journal).toHaveLength(4));
  expect(adapter.getSnapshot().nightInformation?.map(item => item.id)).toEqual(['game:revealed:j1']);
  expect(adapter.getSnapshot().nightInformation?.[0]?.sourceRoleId).toBe('');
  expect(personalJournalEntries(adapter.getSnapshot().journal, 1).map(item => item.id)).toEqual(['j1']);
  expect(adapter.getSnapshot().journal[3]?.audience.kind).toBe('public');
  expect(adapter.getSnapshot().journal[0]).not.toHaveProperty('time');
  adapter.dispose?.();
});

it('renders public vote outcomes, execution without death, and daytime death accurately', async () => {
  const adapter = start(); const snapshot = live();
  serveJournal([
    journalEntry(1, { type: 'vote.settled', nominator: 1, nominee: 2, votes: 3, threshold: 3, result: 'passed', tied: true, invalidated: false }, { day: 1, phase: 'day' }),
    journalEntry(2, { type: 'execution.resolved', seat: 2, died: false }, { day: 1, phase: 'day' }),
    journalEntry(3, { type: 'life.changed', seat: 3, alive: false }, { day: 1, phase: 'day' }),
    journalEntry(4, { type: 'vote.settled', nominator: 1, nominee: 2, votes: 2, threshold: 3, result: 'rejected', tied: false, invalidated: true }, { day: 1, phase: 'day' }),
  ]); snapshot.game!.journalHead = 4; transport.receive(snapshot);
  await vi.waitFor(() => expect(adapter.getSnapshot().journal).toHaveLength(4));
  const entries = adapter.getSnapshot().journal;
  expect(renderJournalEntry(entries[0]!)).toContain('平票'); expect(renderJournalEntry(entries[0]!)).toContain('门槛');
  expect(renderJournalEntry(entries[1]!)).toContain('未死亡');
  expect(entries[2]).toMatchObject({ event: { type: 'life.changed' }, category: 'state' });
  expect(renderJournalEntry(entries[2]!)).not.toContain('夜晚裁定');
  expect(renderJournalEntry(entries[3]!)).toContain('作废');
  adapter.dispose?.();
});

it('derives preparation checks locally and edits clocks without asking the server', async () => {
  const adapter = start(); const data = live(); data.game = null;
  data.setup = { ...data.setup, times: { night: 30, chat: 120, nomination: 20, debate: 45, vote: 10 } };
  data.configuration!.distribution = { current: { townsfolk: 0, outsider: 0, minion: 0, demon: 0 }, target: { townsfolk: 3, outsider: 0, minion: 1, demon: 1 } };
  data.configuration!.presetCandidates = [{ seat: 1, roles: ['imp'] }];
  data.configuration!.setupIssues = [{ code: 'missing-role', seat: 1, message: 'missing' }];
  transport.receive(data);
  expect(adapter.getSnapshot()).toMatchObject({ times: { chat: 120 }, setupIssues: [] });
  expect(adapter.getSnapshot().presetCandidates?.[0]?.roles).toContain('Washerwoman');
  await adapter.dispatch({ type: 'time', key: 'chat', value: 180 });
  expect(adapter.getSnapshot().times.chat).toBe(180);
  expect(transport.request).not.toHaveBeenCalled();
});

it('isolates preparation edits and removal between a live session and an online room with identical room keys', async () => {
  const data = live();
  data.game = null;
  const open = (simulation = false) => {
    const adapter = createRemoteAdapter(room, undefined, simulation ? { liveStorytelling: true } : {});
    adapter.subscribe(() => {});
    transport.status('connected');
    transport.receive(data);
    return adapter;
  };
  const online = open();
  await online.dispatch({ type: 'randomize' });
  await online.dispatch({ type: 'time', key: 'chat', value: 180 });
  online.dispose?.();
  const assistant = open(true);
  expect(assistant.getSnapshot().times.chat).toBe(300);
  await assistant.dispatch({ type: 'randomize' });
  await assistant.dispatch({ type: 'time', key: 'chat', value: 240 });
  assistant.dispose?.();
  const resumed = open(true);
  expect(resumed.getSnapshot().times.chat).toBe(240);
  transport.removed('closed');
  const restored = open();
  expect(restored.getSnapshot().times.chat).toBe(180);
  restored.dispose?.();
});

it('keeps dealt roles in preparation until the first enterNight operation', () => {
  const adapter = start(); const snapshot = live();
  snapshot.game!.lifecycle = 'ready';
  snapshot.game!.busy = false;
  transport.receive(snapshot);
  expect(adapter.getSnapshot()).toMatchObject({ phase: 'setup', rolesDealt: true });
  snapshot.game!.operation = 'enterNight'; snapshot.game!.busy = true;
  transport.receive(snapshot);
  expect(adapter.getSnapshot().phase).toBe('night');
});

it('uses the drunk disguise for the information decision and labels red-herring setup', async () => {
  const adapter = start(); const snapshot = live([{ roleId: 'drunk', reference: { reason: 'malady', truth: { type: 'twoPlayersOneRole' } } }]);
  serveJournal([journalEntry(1, { type: 'information.received', recipientSeat: 1, channel: 'setup', displayRole: 'librarian', actualMessage: { type: 'identity', role: 'librarian', alignment: 'good' } })]);
  snapshot.game!.players[0]!.role = 'drunk';
  snapshot.game!.journalHead = 1;
  transport.receive(snapshot);
  await vi.waitFor(() => expect(action(adapter)).toMatchObject({ roleId: 'Librarian', canAdjust: true }));
  transport.receive(live([{ type: 'choosePlayer', roleId: 'fortuneteller', min: 1, max: 1, pairs: [] }]));
  expect(action(adapter).setup).toBe('redHerring');
});

it('keeps the Drunk setup identity and decision label while rendering a false ability identity', async () => {
  const adapter = start();
  const snapshot = live([{ roleId: 'drunk', reference: { reason: 'malady', truth: { type: 'evilNeighborPairs', count: 0 } } }]);
  snapshot.game!.players[0]!.role = 'drunk';
  const entries = [journalEntry(1, { type: 'information.received', recipientSeat: 1, channel: 'setup',
    displayRole: 'chef', actualMessage: { type: 'identity', role: 'chef', alignment: 'good' } })];
  serveJournal(entries);
  snapshot.game!.journalHead = 1;
  transport.receive(snapshot);
  await vi.waitFor(() => expect(action(adapter)).toMatchObject({ roleId: 'Chef', canAdjust: true }));
  expect(adapter.getSnapshot()).toMatchObject({ secretSeats: [expect.objectContaining({ perceivedRole: 'Chef' }), ...Array(4).fill(expect.anything())] });

  const falseReceipt = journalEntry(2, { type: 'information.received', recipientSeat: 1, channel: 'ability',
    displayRole: 'chef', actualMessage: { type: 'identity', role: 'imp', alignment: 'evil' } });
  entries.push(falseReceipt);
  snapshot.game!.journalHead = 2;
  transport.receive(snapshot);
  await vi.waitFor(() => expect(adapter.getSnapshot().journal).toHaveLength(2));
  expect.soft(action(adapter)).toMatchObject({ roleId: 'Chef', canAdjust: true });
  expect.soft(adapter.getSnapshot()).toMatchObject({ secretSeats: [expect.objectContaining({ perceivedRole: 'Chef' }), ...Array(4).fill(expect.anything())] });
  expect(adapter.getSnapshot().journal[1]).toEqual(falseReceipt);
  expect(renderJournalEntry(adapter.getSnapshot().journal[1]!)).toContain('能力');
  expect(renderJournalEntry(adapter.getSnapshot().journal[1]!)).toContain('你的角色是小恶魔，阵营为邪恶');

  entries.push(journalEntry(3, { type: 'information.received', recipientSeat: 1, channel: 'setup',
    actualMessage: { type: 'identity', role: 'librarian', alignment: 'good' } }));
  snapshot.game!.journalHead = 3;
  transport.receive(snapshot);
  await vi.waitFor(() => expect(action(adapter)).toMatchObject({ roleId: 'Librarian' }));
  expect(adapter.getSnapshot()).toMatchObject({ secretSeats: [expect.objectContaining({ perceivedRole: 'Librarian' }), ...Array(4).fill(expect.anything())] });
  expect(adapter.getSnapshot().journal[1]).toEqual(falseReceipt);
  adapter.dispose?.();
});

it('does not overwrite a pushed seat change with a late manual refresh response', async () => {
  const adapter = start(); const initial = live(); initial.game = null; initial.room.status = 'lobby';
  transport.receive(initial);
  let resolve!: (snapshot: SnapshotDto) => void;
  transport.request.mockReturnValueOnce(new Promise<SnapshotDto>(done => { resolve = done; }));
  const pending = adapter.dispatch({ type: 'refresh' });
  const updated = { ...initial, room: { ...initial.room, version: 2, members: initial.room.members.map(member => member.accountId === 'p1' ? { ...member, seat: null } : member) } };
  transport.receive(updated);
  resolve(initial); await pending;
  expect(adapter.getSnapshot().roomMembers?.find(member => member.id === 'p1')?.seat).toBeNull();
});

it('uses backend combination candidates in the original information card and submits one answer', async()=>{
  const adapter=start();transport.receive(live([{}]));
  expect(adapter.getSnapshot().network?.busy).toBe(false);
  expect(action(adapter)).toMatchObject({actorId:'1',roleId:'Washerwoman',stage:'decision'});
  adapter.dispatch({type:'selectInformation',actionId:'d1',key:'player1',id:'4'});
  expect(action(adapter).informationChoice?.eligiblePlayers[1]).toEqual(['2','3']);
  adapter.dispatch({type:'selectInformation',key:'player2',id:'2'});
  expect(action(adapter).informationChoice?.eligibleRoles).toEqual(['Librarian']);
  expect(()=>adapter.dispatch({type:'selectInformation',key:'role',id:'Investigator'})).toThrow();
  adapter.dispatch({type:'selectInformation',key:'role',id:'Librarian'});
  await adapter.dispatch({type:'resolve',actionId:'d1'});
  expect(gameInformationSchema.parse(transport.request.mock.calls.at(-1)![0].payload.answer)).toEqual({ type: 'twoPlayersOneRole', players: [{ seat: 4 }, { seat: 2 }], role: 'librarian' });
  expect(transport.request).toHaveBeenLastCalledWith({type:'decision.answer',payload:{roomId:room.id,decisionId:'d1',answer:{type:'twoPlayersOneRole',players:[{seat:4},{seat:2}],role:'librarian'}}});
  expect(()=>adapter.dispatch({type:'resolve',actionId:'stale'})).toThrow();
});

it('atomically replaces pair drafts in either order and checks compatibility with the chosen role', () => {
  const adapter = start();
  transport.receive(live([{ pairs: [
    { first: 1, second: 2, roles: ['librarian'] }, { first: 3, second: 4, roles: ['librarian'] },
    { first: 3, second: 5, roles: ['investigator'] },
  ] }]));
  const setPlayers = (ids: string[]) => adapter.dispatch({ type: 'selectInformation', actionId: 'd1', key: 'players', ids });
  setPlayers(['1', '2']);
  adapter.dispatch({ type: 'selectInformation', actionId: 'd1', key: 'role', id: 'Librarian' });
  expect(action(adapter).informationChoice?.eligiblePairs).toEqual([['1', '2'], ['3', '4']]);
  for (const invalid of [['2', '3'], ['3', '5'], ['4', '4'], ['1', '2', '3']]) expect(() => setPlayers(invalid)).toThrow();
  expect(action(adapter).informationChoice).toMatchObject({ players: ['1', '2'], roleId: 'Librarian', ready: true });
  setPlayers(['4', '3']);
  expect(action(adapter).informationChoice).toMatchObject({ players: ['4', '3'], roleId: 'Librarian', ready: true });
  setPlayers([]);
  expect(action(adapter).informationChoice).toMatchObject({ players: [null, null], roleId: 'Librarian', ready: false });
});

it('previews partial pair drafts locally and sends no answer until the complete pair is submitted', async () => {
  const adapter = start();
  transport.receive(live([{}]));
  transport.request.mockClear();
  adapter.dispatch({ type: 'selectInformation', actionId: 'd1', key: 'players', ids: ['2'] });
  expect(action(adapter).informationChoice).toMatchObject({ players: ['2', null], ready: false });
  expect(() => adapter.dispatch({ type: 'resolve', actionId: 'd1' })).toThrow();
  adapter.dispatch({ type: 'selectInformation', actionId: 'd1', key: 'players', ids: [] });
  expect(action(adapter).informationChoice).toMatchObject({ players: [null, null], ready: false });
  adapter.dispatch({ type: 'selectInformation', actionId: 'd1', key: 'players', ids: ['2', '4'] });
  adapter.dispatch({ type: 'selectInformation', actionId: 'd1', key: 'role', id: 'Librarian' });
  expect(action(adapter).informationChoice?.ready).toBe(true);
  expect(transport.request).not.toHaveBeenCalled();
  await adapter.dispatch({ type: 'resolve', actionId: 'd1' });
  expect(transport.request).toHaveBeenCalledExactlyOnceWith({ type: 'decision.answer', payload: {
    roomId: room.id, decisionId: 'd1', answer: { type: 'twoPlayersOneRole', players: [{ seat: 2 }, { seat: 4 }], role: 'librarian' },
  } });
  adapter.dispose?.();
});

it('switches between live player and role fields, rolls back only the cancelled field, and sends one final answer', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  const adapter = start();
  transport.receive(live([{ pairs: [{ first: 2, second: 4, roles: ['librarian', 'investigator'] }] }]));
  transport.request.mockClear();
  render(createElement(GameRoom, { room, adapterFactory: () => adapter, onLeave() {}, onProfile() {} }));
  fireEvent.click(screen.getByRole('tab', { name: '能力决策' }));
  const panel = within(screen.getByRole('tabpanel', { name: '能力决策' }));
  const playerChoice = panel.getByRole('button', { name: '选择 2 名玩家' });
  fireEvent.click(playerChoice);
  fireEvent.click(screen.getByRole('button', { name: /^2号，玩家2/ }));
  expect(playerChoice.textContent).toContain('2号 玩家2');
  expect(panel.getByRole<HTMLButtonElement>('button', { name: '确认发送' }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /^4号，玩家4/ }));
  fireEvent.click(panel.getByRole('button', { name: '选择角色' }));
  expect(screen.getByRole('tab', { name: '剧本信息' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: /^图书管理员：/ }));
  expect(playerChoice.textContent).toMatch(/2号 玩家2.*4号 玩家4/);
  expect(panel.getByRole('button', { name: /选择角色/ }).textContent).toContain('librarian');
  fireEvent.click(playerChoice);
  fireEvent.click(screen.getByRole('button', { name: /^4号，玩家4/ }));
  expect(playerChoice.querySelectorAll('.game-seat--empty')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(playerChoice.textContent).toMatch(/2号 玩家2.*4号 玩家4/);
  expect(panel.getByRole('button', { name: /选择角色/ }).textContent).toContain('librarian');
  fireEvent.click(panel.getByRole('button', { name: /选择角色/ }));
  fireEvent.click(screen.getByRole('button', { name: /^调查员：/ }));
  expect(panel.getByRole('button', { name: /选择角色/ }).textContent).toContain('investigator');
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(panel.getByRole('button', { name: /选择角色/ }).textContent).toContain('librarian');
  expect(playerChoice.textContent).toMatch(/2号 玩家2.*4号 玩家4/);
  expect(transport.request).not.toHaveBeenCalled();
  fireEvent.click(playerChoice);
  fireEvent.click(panel.getByRole('button', { name: '确认发送' }));
  expect(screen.queryByRole('button', { name: '取消' })).toBeNull();
  expect(transport.request).toHaveBeenCalledExactlyOnceWith({ type: 'decision.answer', payload: {
    roomId: room.id, decisionId: 'd1', answer: { type: 'twoPlayersOneRole', players: [{ seat: 2 }, { seat: 4 }], role: 'librarian' },
  } });
  vi.unstubAllGlobals();
});

it('reflects pair clear controls in the open seat picker without resurrecting a cleared player', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  const adapter = start();
  transport.receive(live([{ allowNone: true, pairs: [{ first: 2, second: 4, roles: ['librarian', 'investigator'] }] }]));
  render(createElement(GameRoom, { room, adapterFactory: () => adapter, onLeave() {}, onProfile() {} }));
  fireEvent.click(screen.getByRole('tab', { name: '能力决策' }));
  const panel = within(screen.getByRole('tabpanel', { name: '能力决策' }));
  const choice = panel.getByRole('button', { name: '选择 2 名玩家' });
  fireEvent.click(choice);
  fireEvent.click(screen.getByRole('button', { name: /^2号，玩家2/ }));
  fireEvent.click(screen.getByRole('button', { name: /^4号，玩家4/ }));
  fireEvent.click(panel.getByRole('button', { name: '清除玩家选择' }));
  expect(choice.querySelectorAll('.game-seat--empty')).toHaveLength(2);
  expect(screen.getByRole('button', { name: /^2号，玩家2/ }).getAttribute('aria-pressed')).toBe('false');
  expect(screen.getByRole('button', { name: /^4号，玩家4/ }).getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(screen.getByRole('button', { name: /^2号，玩家2/ }));
  expect(choice.textContent).toContain('2号 玩家2');
  expect(choice.textContent).not.toContain('4号 玩家4');
  expect(choice.querySelectorAll('.game-seat--empty')).toHaveLength(1);
  fireEvent.click(panel.getByRole('button', { name: '没有镇民在场' }));
  expect(screen.queryByRole('button', { name: '取消' })).toBeNull();
  expect(action(adapter).informationChoice?.noneSelected).toBe(true);
  expect(transport.request).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'decision.answer' }));
});

it('restores the previous pair draft when disconnect cancels an active picker', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  const adapter = start();
  transport.receive(live([{ pairs: [{ first: 2, second: 4, roles: ['librarian', 'investigator'] }] }]));
  adapter.dispatch({ type: 'selectInformation', actionId: 'd1', key: 'players', ids: ['2'] });
  render(createElement(GameRoom, { room, adapterFactory: () => adapter, onLeave() {}, onProfile() {} }));
  fireEvent.click(screen.getByRole('tab', { name: '能力决策' }));
  const choice = screen.getByRole('button', { name: '选择 2 名玩家' });
  fireEvent.click(choice);
  fireEvent.click(screen.getByRole('button', { name: /^4号，玩家4/ }));
  expect(choice.textContent).toContain('4号 玩家4');
  act(() => transport.status('disconnected'));
  expect(screen.queryByRole('button', { name: '取消' })).toBeNull();
  expect(choice.textContent).toContain('2号 玩家2');
  expect(choice.textContent).not.toContain('4号 玩家4');
  expect(action(adapter).informationChoice?.players).toEqual(['2', null]);
  expect(transport.request).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'decision.answer' }));
});

it('keeps player choices owned, preserves private information receipts, and never sends ticks', async()=>{
  const host=start();transport.receive(live([{type:'choosePlayer',kind:'choose',ownerSeat:4,actorSeat:4,roleId:'poisoner',canAnswer:false,candidates:[1,2,3,4,5],pairs:[],roles:[]}])) ;
  expect(action(host)).toMatchObject({roleId:'Poisoner',stage:'choose',status:'active',canAnswer:false});
  expect(()=>host.dispatch({type:'submitAction',ids:['1']})).toThrow();
  const player=start(true);const snapshot=live([{type:'choosePlayer',kind:'choose',ownerSeat:1,canAnswer:true,candidates:[2],min:1,max:1,pairs:[],roles:[]}],true);transport.receive(snapshot);
  await player.dispatch({type:'submitAction',ids:['2'],roleIds:[]});
  expect(transport.request).toHaveBeenLastCalledWith({type:'decision.answer',payload:{roomId:room.id,decisionId:'d1',answer:[2]}});
  serveJournal([journalEntry(1, { type: 'information.received', recipientSeat: 1, displayRole: 'washerwoman', channel: 'ability', actualMessage: { type: 'twoPlayersOneRole', players: [{ seat: 2 }, { seat: 4 }], role: 'librarian' } })]);
  snapshot.game!.decisions=[];snapshot.game!.journalHead=1;
  transport.receive(snapshot);
  await vi.waitFor(()=>expect(player.getSnapshot().nightInformation?.[0]).toMatchObject({sourceRoleId:'Washerwoman',roleId:'Librarian',playerIds:['2','4']}));
  expect(player.getSnapshot()).not.toHaveProperty('secretSeats');
  snapshot.game!.phase='day';snapshot.game!.dayStage='vote';snapshot.game!.voting={id:'vote-current',nominator:2,nominee:5,order:[2,1],cursor:1,deadline:Date.now()+5000,ballots:[{seat:2,raised:false,counted:false},{seat:1,raised:false}]};
  transport.receive(snapshot);
  expect(player.getSnapshot().nomination?.votes).toEqual({'2':false});
  expect(()=>player.dispatch({type:'vote',voterId:'2',yes:true})).toThrow();
  expect(()=>player.dispatch({type:'vote',actionId:'stale',yes:true})).toThrow();
  await player.dispatch({type:'vote',actionId:'vote-current',voterId:'1',voteTargetId:'5',yes:true,useDeadVote:false});
  expect(transport.request).toHaveBeenLastCalledWith({type:'vote.set',payload:{roomId:room.id,voteId:'vote-current',raised:true,useDeadVote:false}});
  const calls=transport.request.mock.calls.length;player.dispatch({type:'tick',now:999999});expect(transport.request).toHaveBeenCalledTimes(calls);
  player.clear();expect(transport.dispose).toHaveBeenCalled();
});

it.each(['philosopher', 'courtier'])('sends an optional %s role pass as null through the real adapter', async roleId => {
  const adapter = start(true);
  transport.receive(live([{ type:'chooseRole', kind:'choose', ownerSeat:1, actorSeat:1, roleId,
    candidates:[], roles:['librarian'], min:0, max:1, allowNone:true, pairs:[] }], true));
  await adapter.dispatch({ type:'submitAction', actionId:'d1', roleIds:[] });
  expect(transport.request).toHaveBeenLastCalledWith({ type:'decision.answer',
    payload:{roomId:room.id,decisionId:'d1',answer:null} });
  adapter.dispose?.();
});

it('rejects empty required roles and unauthorized optional roles before sending an answer', () => {
  const adapter = start(true);
  const decision = { type:'chooseRole' as const, kind:'choose' as const, ownerSeat:1, actorSeat:1,
    candidates:[], roles:['librarian'], min:1, max:1, allowNone:false, pairs:[] };
  transport.receive(live([decision], true));
  expect(() => adapter.dispatch({type:'submitAction',roleIds:[]})).toThrow('请从可选范围内选择角色');
  transport.receive(live([{...decision,min:0,allowNone:true}], true));
  expect(() => adapter.dispatch({type:'submitAction',roleIds:['Imp']})).toThrow('请从可选范围内选择角色');
  expect(transport.request).not.toHaveBeenCalledWith(expect.objectContaining({type:'decision.answer'}));
  adapter.dispose?.();
});

it.each([
  {roleId:'philosopher',type:'chooseRole' as const,roles:['librarian'],max:1,answer:null,text:'你今晚保留了能力。'},
  {roleId:'seamstress',type:'choosePlayer' as const,roles:[],max:2,answer:[],text:'你今晚保留了能力。'},
])('shows the submitted empty $roleId choice through the workspace and real adapter', async choice => {
  vi.stubGlobal('ResizeObserver',class {observe(){} disconnect(){}});
  const adapter = start(true);
  const data = live([{type:choice.type,kind:'choose',ownerSeat:1,actorSeat:1,roleId:choice.roleId,
    min:0,max:choice.max,allowNone:choice.type==='chooseRole',candidates:choice.type==='choosePlayer'?[2,3]:[],roles:choice.roles,pairs:[]}],true);
  data.game!.self!.role=choice.roleId;
  transport.receive(data);
  render(createElement(GameRoom,{room:{...room,viewer:'player',profile:{...room.profile,id:'p1'}},adapterFactory:()=>adapter,
    onLeave:()=>{},onProfile:()=>{},active:false}));
  fireEvent.click(screen.getByRole('button',{name:'本次不使用'}));
  expect(await screen.findByText(choice.text)).toBeTruthy();
  expect(screen.getByText('已提交')).toBeTruthy();
  expect(transport.request).toHaveBeenCalledWith({type:'decision.answer',payload:{roomId:room.id,decisionId:'d1',answer:choice.answer}});
});

it('selects the Dreamer target from authoritative snapshots and sends its numeric seat', async () => {
  vi.stubGlobal('ResizeObserver',class {observe(){} disconnect(){}});
  const adapter = start(true);
  const data = live([{type:'choosePlayer',kind:'choose',ownerSeat:1,actorSeat:1,roleId:'dreamer',
    min:1,max:1,candidates:[2,3],roles:[],pairs:[]}],true);
  data.game!.self!.role='dreamer';
  transport.receive(data);
  render(createElement(GameRoom,{room:{...room,viewer:'player',profile:{...room.profile,id:'p1'}},adapterFactory:()=>adapter,
    onLeave:()=>{},onProfile:()=>{},active:false}));
  fireEvent.click(screen.getByRole('button',{name:'选择一名玩家'}));
  act(()=>transport.receive({...data}));
  const target = screen.getByRole<HTMLButtonElement>('button',{name:/^2号，玩家2/});
  expect(target.disabled).toBe(false);
  fireEvent.click(target);
  fireEvent.click(screen.getByRole('button',{name:'确认选择'}));
  await vi.waitFor(()=>expect(transport.request).toHaveBeenCalledWith({type:'decision.answer',
    payload:{roomId:room.id,decisionId:'d1',answer:[2]}}));
});

it('lets the storyteller answer a storyteller-owned successor choice without impersonating a player', async()=>{
  const adapter=start();transport.receive(live([{type:'choosePlayer',kind:'storyteller',actorSeat:5,roleId:'imp',ownerSeat:undefined,canAnswer:true,candidates:[4],pairs:[],roles:[]}]));
  expect(action(adapter)).toMatchObject({roleId:'Imp',stage:'choose',canAnswer:true});
  await adapter.dispatch({type:'submitAction',actionId:'d1',ids:['4']});
  expect(transport.request).toHaveBeenCalledWith({type:'decision.answer',payload:{roomId:room.id,decisionId:'d1',answer:[4]}});
});

it('sends selected bluffs immediately and rejects duplicate submissions', async()=>{
  const adapter=start();transport.receive(live([{type:'bluffs',roles:['chef','empath','fortune-teller'],pairs:[],candidates:[],actorSeat:5,roleId:'imp',min:3,max:3}]));
  expect(action(adapter)).toMatchObject({roleId:'__bluffs',stage:'choose',roleCount:3});
  const sending = adapter.dispatch({type:'submitAction',roleIds:['Chef','Empath','Fortuneteller'],ids:[]});
  expect(action(adapter)).toMatchObject({stage:'decision',canAnswer:false,roleTargets:['Chef','Empath','Fortuneteller']});
  expect(transport.request).toHaveBeenCalledWith({type:'decision.answer',payload:{roomId:room.id,decisionId:'d1',answer:['chef','empath','fortune-teller']}});
  expect(()=>adapter.dispatch({type:'submitAction',roleIds:['Chef','Empath','Fortuneteller']})).toThrow();
  expect(transport.request).toHaveBeenCalledTimes(1);
  await sending;
  transport.status('disconnected');expect(()=>adapter.dispatch({type:'resolve'})).toThrow();
});

it('retains bluff choices after a failed send and permits retrying', async () => {
  const adapter = start();
  transport.receive(live([{ type:'bluffs', roles:['chef','empath','monk'], min:3, max:3, pairs:[] }]));
  transport.request.mockRejectedValueOnce(new Error('发送失败'));
  await expect(adapter.dispatch({ type:'submitAction', actionId:'d1', roleIds:['Chef','Empath','Monk'] })).rejects.toThrow('发送失败');
  expect(action(adapter)).toMatchObject({ canAnswer:true, roleTargets:['Chef','Empath','Monk'] });
  await adapter.dispatch({ type:'submitAction', actionId:'d1', roleIds:['Chef','Empath','Monk'] });
  expect(transport.request).toHaveBeenCalledTimes(2);
});

it('renders successive setup decisions from the server and keeps the active bluffs form', async () => {
  const adapter = start();
  const reference = { audience: 'minions', demon: { seat: 5, alive: true }, minions: [{ seat: 4, alive: true }] };
  transport.receive(live([{ id: 'recognize-minions', type: 'recognition', actorSeat: 5, roleId: 'imp', reference }]));
  expect(action(adapter)).toMatchObject({ roleId: '__minions', recognition: { recipientIds: ['4'] } });
  await adapter.dispatch({ type: 'answer', actionId: 'recognize-minions', answer: true });
  transport.receive(live([{ id: 'recognize-demon', type: 'recognition', actorSeat: 5, roleId: 'imp', reference: { ...reference, audience: 'demon' } }]));
  transport.receive(live([{ id: 'bluffs', type: 'bluffs', actorSeat: 5, roleId: 'imp', min: 3, max: 3 }]));
  const snapshot = adapter.getSnapshot();
  expect(isStoryteller(snapshot) && snapshot.queue.map(item => [item.roleId, item.status])).toEqual([
    ['__bluffs', 'active'],
  ]);
});

it('restores each Demon setup step and its recipient without duplicating the active decision', () => {
  const adapter = start();
  const data = live([{ id: 'bluffs', type: 'bluffs', actorSeat: 5, roleId: 'imp', min: 3, max: 3,
    presentation: { actionId: 'bluff-action', groupId: 'send-bluffs', stepIndex: 0 } }]);
  data.game!.actions = [
    { id: 'recognize-minions', night: 1, actorSeat: 5, roleId: 'imp', state: 'completed', targets: [], roleTargets: [], setup: { kind: 'minionRecognition', recipientSeats: [4] } },
    { id: 'recognize-demon', night: 1, actorSeat: 5, roleId: 'imp', state: 'completed', targets: [], roleTargets: [], setup: { kind: 'demonRecognition', recipientSeats: [5] } },
    { id: 'send-bluffs', night: 1, actorSeat: 5, roleId: 'imp', state: 'running', targets: [], roleTargets: [], setup: { kind: 'demonBluffs', recipientSeats: [5] } },
    { id: 'other-bluffs', night: 1, actorSeat: 3, roleId: 'imp', state: 'queued', targets: [], roleTargets: [], setup: { kind: 'demonBluffs', recipientSeats: [3] } },
  ];
  transport.receive(data);
  const snapshot = adapter.getSnapshot();
  expect(isStoryteller(snapshot) && snapshot.queue.map(item => [item.roleId, item.status])).toEqual([
    ['__minions', 'done'], ['__demon', 'done'], ['__bluffs', 'active'], ['__bluffs', 'waiting'],
  ]);
  if (!isStoryteller(snapshot)) throw new Error('Expected Storyteller snapshot');
  render(createElement(NightQueue, { snapshot }));
  const rows = screen.getAllByRole('listitem');
  expect(rows).toHaveLength(3);
  expect(rows[0]?.textContent).toContain('4号');
  expect(rows[0]?.textContent).toContain('5号');
  expect(rows[0]?.textContent).toContain('邪恶互认');
  expect(rows[1]?.textContent).toContain('5号');
  expect(rows[2]?.textContent).toContain('3号');
  expect(screen.getAllByText('小恶魔')).toHaveLength(2);
});

it('projects all room members to every viewer and lets the storyteller seat one before the game starts', async()=>{
  const adapter=start();const snapshot=live();snapshot.game=null;snapshot.room.status='lobby';
  snapshot.room.members=snapshot.room.members.map(member=>member.accountId==='p2'
    ?{...member,seat:null,avatar:'/api/avatars/p2/0123456789abcdef.png',bubbleThemeId:'theme-p2'}
    :member.accountId==='p3'?{...member,avatar:'/api/avatars/p3/fedcba9876543210.webp',cardBackId:'back_dusk'}:member);
  snapshot.room.members.push({accountId:'late',displayName:'迟到玩家',seat:null,joinedAt:1});
  transport.receive(snapshot);
  expect(adapter.getSnapshot().roomMembers).toEqual([
    {id:'host',name:'说书人',seat:null,host:true,storyteller:true,self:true},
    {id:'p1',name:'玩家1',seat:1,host:false,storyteller:false,self:false},
    {id:'p2',name:'玩家2',avatar:'/api/avatars/p2/0123456789abcdef.png',bubbleThemeId:'theme-p2',seat:null,host:false,storyteller:false,self:false},
    {id:'p3',name:'玩家3',avatar:'/api/avatars/p3/fedcba9876543210.webp',seat:3,host:false,storyteller:false,self:false},
    {id:'p4',name:'玩家4',seat:4,host:false,storyteller:false,self:false},
    {id:'p5',name:'玩家5',seat:5,host:false,storyteller:false,self:false},
    {id:'late',name:'迟到玩家',seat:null,host:false,storyteller:false,self:false},
  ]);
  expect(adapter.getSnapshot().seats.find(seat=>seat.number===3)?.avatar).toBe('/api/avatars/p3/fedcba9876543210.webp');
  expect(adapter.getSnapshot().seats.find(seat=>seat.number===3)?.cardBackId).toBe('back_dusk');
  await adapter.dispatch({type:'assignSeat',id:'late',value:2});
  expect(transport.request).toHaveBeenLastCalledWith({type:'room.assignSeat',payload:{roomId:room.id,targetId:'late',seat:2}});
  const player=start(true);transport.receive(snapshot);
  expect(player.getSnapshot().roomMembers?.find(member=>member.self)).toMatchObject({id:'p1',seat:1});
});

it('keeps voice available when a guest takes over a room with AI seats, allowing only removal', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const guestRoom = { ...room, profile: { ...room.profile, guest: true as const } };
  const snapshot = networkSnapshot();
  snapshot.room.id = room.id;
  snapshot.room.members[0]!.guest = true;
  snapshot.room.members[1]!.ai = true;
  const api = vi.mocked(http).mockClear().mockResolvedValueOnce({ enabled: true, hostControl: { createdAt: 1, paused: false } });
  render(createElement(GameRoom, { room: guestRoom, onLeave() {}, onProfile() {} }));
  act(() => { transport.status('connected'); transport.receive(snapshot); });
  expect(await screen.findByRole('button', { name: '加入语音' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '核对并分发角色' })).toHaveProperty('disabled', true);
  fireEvent.click(screen.getByRole('tab', { name: '房间管理' }));
  expect(screen.getByRole('button', { name: '暂停语音' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /添加 AI|用 AI 填满空座位/ })).toBeNull();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '清除全部 AI' })); });
  expect(transport.request).toHaveBeenCalledWith({ type: 'room.clearAiSeats', payload: { roomId: room.id } });
  expect(api.mock.calls.map(([path]) => path)).toEqual(['/voice?roomId=' + room.id]);
});

it('marks guest participants on the table and omits protected avatars for a guest viewer', () => {
  const adapter = createRemoteAdapter({ ...room, profile: { ...room.profile, guest: true } });
  adapter.subscribe(() => {});
  transport.status('connected');
  const snapshot = live();
  snapshot.room.members[0]!.guest = true;
  snapshot.room.members[1]!.guest = true;
  snapshot.room.members[2]!.avatar = '/api/avatars/p2/0123456789abcdef.png';
  transport.receive(snapshot);
  expect(adapter.getSnapshot().seats[0]?.guest).toBe(true);
  expect(adapter.getSnapshot().roomMembers[1]?.guest).toBe(true);
  expect(adapter.getSnapshot().seats[1]?.avatar).toBeUndefined();
  expect(adapter.getSnapshot().roomMembers[2]?.avatar).toBeUndefined();
  adapter.dispose?.();
});

it('lets only the room host kick a member while the room is in the lobby', async()=>{
  const adapter=start();const snapshot=live();snapshot.game=null;snapshot.room.status='lobby';transport.receive(snapshot);
  await adapter.dispatch({type:'kick',id:'p3'});
  expect(transport.request).toHaveBeenLastCalledWith({type:'room.kick',payload:{roomId:room.id,targetId:'p3'}});
  expect(()=>adapter.dispatch({type:'kick',id:'host'})).toThrow('不能移出自己');
  transport.receive(live());
  expect(()=>adapter.dispatch({type:'kick',id:'p2'})).toThrow('对局开始后不能移出成员');
  const player=start(true);transport.receive(live());
  expect(()=>player.dispatch({type:'kick',id:'p2'})).toThrow('仅房主可以移出成员');
});

it('lets only the room host dissolve a lobby or finished room', async()=>{
  const adapter=start();const lobby=live();lobby.game=null;lobby.room.status='lobby';transport.receive(lobby);
  await adapter.dispatch({type:'close'});
  expect(transport.request).toHaveBeenLastCalledWith({type:'room.close',payload:{roomId:room.id}});
  const finished=live();finished.room.status='finished';finished.game!.lifecycle='ended';transport.receive(finished);
  await adapter.dispatch({type:'close'});
  expect(transport.request).toHaveBeenLastCalledWith({type:'room.close',payload:{roomId:room.id}});
  transport.receive(live());
  expect(()=>adapter.dispatch({type:'close'})).toThrow('请在对局结束后再解散房间');
  const player=start(true);transport.receive(lobby);
  expect(()=>player.dispatch({type:'close'})).toThrow('仅房主可以解散房间');
});

it('binds a room abort to the active game and room host independently of the storyteller', async () => {
  const host = start(true);
  const data = live([], true);
  const command = { type: 'abortRoom', gameId: data.game!.id } as const;
  transport.receive(data);
  expect(() => host.dispatch(command)).toThrow('仅房主');
  data.room.hostId = 'p1';
  data.room.storyteller = { kind: 'ai' };
  transport.receive(data);
  expect(() => host.dispatch({ ...command, gameId: 'previous' })).toThrow('已变化');
  await host.dispatch(command);
  expect(transport.request).toHaveBeenCalledWith({ type: 'room.abort', payload: { roomId: room.id, gameId: data.game!.id } });
  data.game!.lifecycle = 'ended';
  transport.receive(data);
  expect(() => host.dispatch(command)).toThrow('已变化');
  expect(transport.request.mock.calls.filter(([request]) => request.type === 'room.abort')).toHaveLength(1);
});

it('lets a member leave the lobby but blocks hosts, storytellers and active games', async()=>{
  const player=start(true); const lobby=live([],true); lobby.game=null; lobby.room.status='lobby'; transport.receive(lobby);
  await player.dispatch({type:'leave'});
  expect(transport.request).toHaveBeenLastCalledWith({type:'room.leave',payload:{roomId:room.id}});
  const host=start(); transport.receive(lobby);
  expect(()=>host.dispatch({type:'leave'})).toThrow('请先转让房主与说书人身份再离开房间');
  transport.receive({...lobby,room:{...lobby.room,hostId:'someone',storyteller: { kind: 'human', accountId: 'host' }}});
  expect(()=>host.dispatch({type:'leave'})).toThrow('请先转让说书人身份再离开房间');
  const member=start(true); transport.receive(live([],true));
  expect(()=>member.dispatch({type:'leave'})).toThrow('对局进行中不能离开房间');
});

it('keeps edits and random presets local across snapshots, then submits the whole draft exactly once', async () => {
 const adapter=start(); const initial=live(); initial.game=null; transport.receive(initial);
 await adapter.dispatch({type:'preset',id:'1',text:'Washerwoman'});
 transport.receive(structuredClone(initial));
 expect((adapter.getSnapshot() as import('../../src/features/game/model').StorytellerSnapshot).secretSeats[0]?.presetRole).toBe('Washerwoman');
 await adapter.dispatch({type:'preset',id:'1',text:''});
 expect((adapter.getSnapshot() as import('../../src/features/game/model').StorytellerSnapshot).secretSeats[0]?.presetRole).toBeUndefined();
 await adapter.dispatch({type:'script',script:{id:'tb',name:'暗流涌动',roles:roles.map(role=>role.id),minPlayers:5,maxPlayers:15}});
 await adapter.dispatch({type:'randomize'});
 await adapter.dispatch({type:'time',key:'chat',value:180});
 expect(transport.request).not.toHaveBeenCalled();
 expect(adapter.getSnapshot().checklist.every(item=>item.done)).toBe(true);
 await adapter.dispatch({type:'distribute'});
 expect(transport.request).toHaveBeenCalledTimes(1);
 expect(transport.request).toHaveBeenCalledWith({type:'game.start',payload:{roomId:room.id,configuration:expect.objectContaining({seatCount:5,script:expect.objectContaining({id:'tb'}),rolePresets:expect.any(Array),times:expect.objectContaining({chat:180})})}});
 expect(transport.request.mock.calls[0]![0].payload.configuration.rolePresets).toHaveLength(5);
});

it('refuses incomplete drafts locally even when server readiness says yes', () => {
 const adapter=start();const initial=live();initial.game=null;transport.receive(initial);
 expect(()=>adapter.dispatch({type:'distribute'})).toThrow('检查');
 expect(transport.request).not.toHaveBeenCalled();
});

it.each(['addSeat', 'setSeatCount'] as const)('preserves local presets through an acknowledged %s without remote preparation checks', async type => {
 const adapter=start(); const initial=live(); initial.game=null; transport.receive(initial);
 await adapter.dispatch({type:'randomize'});
 const presets=(adapter.getSnapshot() as import('../../src/features/game/model').StorytellerSnapshot).secretSeats.map(seat=>seat.presetRole);
 expect(presets.filter(Boolean)).toHaveLength(5);
 await adapter.dispatch({type,value:6});
 const updated=structuredClone(initial); updated.room.seatCount=updated.setup.seatCount=6; updated.room.version++;
 transport.receive(updated);
 const snapshot=adapter.getSnapshot() as import('../../src/features/game/model').StorytellerSnapshot;
 expect(snapshot.seats).toHaveLength(6);
 expect(snapshot.secretSeats.slice(0,5).map(seat=>seat.presetRole)).toEqual(presets);
 expect(snapshot.secretSeats[5]?.presetRole).toBeUndefined();
 expect(()=>adapter.dispatch({type:'distribute'})).toThrow('检查');
 expect(transport.request.mock.calls.map(([request])=>request.type)).toEqual([type==='addSeat'?'room.addSeat':'room.setSeatCount']);
});

it('edits a Drunk perception locally and sends it only with the final draft', async () => {
 const adapter=start();const initial=structuredClone(networkSnapshot());
 initial.roles.push({id:'baron',name:'男爵',icon:'Baron',team:'minion',enabled:true},
   {id:'chef',name:'厨师',icon:'Chef',team:'townsfolk',enabled:true});
 initial.setup={...initial.setup,script:{...initial.setup.script!,roles:[...initial.setup.script!.roles,'baron','chef']}};
 transport.receive(initial);
 for(const [i,role] of ['Baron','Drunk','Butler','Washerwoman','Empath','Fortuneteller','Imp'].entries()) adapter.dispatch({type:'preset',id:String(i+1),text:role});
 expect(adapter.getSnapshot().checklist.every(item=>item.done)).toBe(false);
 adapter.dispatch({type:'roleChoice',id:'2',key:'disguise',text:'Librarian'});
 expect(adapter.getSnapshot().checklist.every(item=>item.done)).toBe(true);
 expect((adapter.getSnapshot() as import('../../src/features/game/model').StorytellerSnapshot).secretSeats[1]).toMatchObject({presetRole:'Drunk',presetPerceivedRole:'Librarian'});
 expect(transport.request).not.toHaveBeenCalled();
 await adapter.dispatch({type:'distribute'});
 expect(transport.request).toHaveBeenCalledTimes(1);
 expect(transport.request.mock.calls[0]![0].payload.configuration.rolePresets[1]).toEqual({seat:2,role:'drunk',choices:{disguise:'librarian'}});
});

it('普通炼金配方不显示在开局角标，也不会随发牌提交', async () => {
 const adapter = start(); const initial = structuredClone(networkSnapshot());
 initial.roles.push({id:'alchemist',name:'炼金术士',icon:'Alchemist',team:'townsfolk',enabled:true});
 initial.setup = {...initial.setup,script:{...initial.setup.script!,roles:[...initial.setup.script!.roles,'alchemist']}};
 transport.receive(initial);
 for(const [i,role] of ['Alchemist','Librarian','Investigator','Empath','Fortuneteller','Poisoner','Imp'].entries()) adapter.dispatch({type:'preset',id:String(i+1),text:role});
 adapter.dispatch({type:'roleChoice',id:'1',key:'ability',text:'Poisoner'});
 expect(adapter.getSnapshot().setupChoices.find(choice=>choice.seat===1&&choice.id==='ability')).toBeUndefined();
 expect(transport.request).not.toHaveBeenCalled();
 await adapter.dispatch({type:'distribute'});
 expect(transport.request.mock.calls[0]![0].payload.configuration.rolePresets[0]).toEqual({seat:1,role:'alchemist'});
 adapter.dispose?.();
});

it.each([false, true])('提线木偶预留可切回常规，发牌只提交爪牙名额（线下存档 %s）', async offline => {
  const savePreparation = vi.fn();
  const adapter = createRemoteAdapter(room, undefined, offline ? { liveStorytelling: true, savePreparation } : {});
  adapter.subscribe(() => {});
  transport.status('connected');
  const initial = structuredClone(networkSnapshot());
  initial.room.seatCount = initial.setup.seatCount = 5;
  initial.room.members = initial.room.members.filter(member => !member.seat || member.seat <= 5);
  initial.roles.push(
    { id: 'marionette', name: '提线木偶', icon: 'Marionette', team: 'minion', enabled: true },
    { id: 'lil-monsta', name: '小怪宝', icon: 'Lilmonsta', team: 'demon', enabled: true },
  );
  initial.setup.script!.roles = initial.roles.map(role => role.id);
  transport.receive(initial);
  function Workbench() {
    const snapshot = useSyncExternalStore(adapter.subscribe, adapter.getSnapshot);
    return createElement(SettingsPanel, { snapshot, room, begin: () => {}, now: 0, confirm: () => {},
      send: command => { void adapter.dispatch(command); return true; }, distribute: () => { void adapter.dispatch({ type: 'distribute' }); },
    });
  }
  render(createElement(Workbench));
  const pills = within(screen.getByRole('radiogroup', { name: '提线木偶' }));
  expect(pills.getByRole('radio', { checked: true }).textContent).toBe('常规');
  fireEvent.click(pills.getByRole('radio', { name: '预留' }));
  expect(adapter.getSnapshot().distribution?.target).toMatchObject({ townsfolk: 4, minion: 1, demon: 0 });
  fireEvent.click(pills.getByRole('radio', { name: '常规' }));
  expect(adapter.getSnapshot().reservedMinion).toBeUndefined();
  fireEvent.click(pills.getByRole('radio', { name: '预留' }));
  const roles = ['Washerwoman', 'Librarian', 'Investigator', 'Empath', 'Poisoner'];
  act(() => {
    roles.forEach((text, i) => adapter.dispatch({ type: 'preset', id: String(i + 1), text }));
    transport.receive(structuredClone(initial));
  });
  expect(pills.getByRole('radio', { checked: true }).textContent).toBe('预留');
  if (offline) expect(liveDraftSchema.parse(savePreparation.mock.lastCall![0]).reservedMinion).toBe('marionette');
  expect(transport.request).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '核对并分发角色' })); });
  expect(transport.request).toHaveBeenCalledWith({ type: 'game.start', payload: { roomId: room.id, configuration: expect.objectContaining({
    reservedMinion: 'marionette', rolePresets: roles.map((role, i) => ({ seat: i + 1, role: role.toLowerCase() })),
  }) } });
  act(() => { transport.receive(live()); });
  expect(screen.queryByRole('radiogroup', { name: '提线木偶' })).toBeNull();
  adapter.dispose?.();
});

it.each([0, 1])('automatically selects and submits outsider adjustment %i without adding a script preset', async adjustment => {
  const adapter = start();
  const initial = live();
  initial.game = null;
  initial.room.status = 'lobby';
  initial.roles = [...initial.roles,
    { id: 'balloonist', name: '气球驾驶员', icon: 'Balloonist', team: 'townsfolk', enabled: true },
    { id: 'butler', name: '管家', icon: 'Butler', team: 'outsider', enabled: true },
  ];
  initial.setup = { ...initial.setup, script: {
    id: 'setup-fixture', name: '设置测试', roles: initial.roles.map(role => role.id), minPlayers: 5, maxPlayers: 15,
  } };
  transport.receive(initial);
  function Workbench() {
    const snapshot = useSyncExternalStore(adapter.subscribe, adapter.getSnapshot);
    return createElement(SettingsPanel, { snapshot, room, begin: () => {}, now: 0, confirm: () => {},
      send: command => { void adapter.dispatch(command); return true; }, distribute: () => { void adapter.dispatch({ type: 'distribute' }); },
    });
  }
  mockDialogMethods();
  render(createElement(Workbench));
  fireEvent.click(screen.getByRole('button', { name: '选择剧本' }));
  const scriptChoices = within(screen.getByRole('dialog', { name: '选择剧本' })).getAllByRole('button', { name: /^选用/ });
  expect(scriptChoices.slice(0, 3).map(button => button.querySelector('strong')?.textContent)).toEqual(['暗流涌动', '黯月初升', '梦殒春宵']);
  fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));
  expect(adapter.getSnapshot().scriptId).toBe('setup-fixture');
  const roles = ['Balloonist', 'Washerwoman', adjustment === 0 ? 'Investigator' : 'Butler', 'Poisoner', 'Imp'];
  await act(async () => { await adapter.dispatch({ type: 'preset', id: '1', text: roles[0]! }); });
  const group = screen.getByRole('radiogroup', { name: '调整外来者数量' });
  expect(within(group).getByRole('radio', { checked: true }).textContent).toBe('0');
  await act(async () => {
    for (const [i, role] of roles.slice(1).entries()) await adapter.dispatch({ type: 'preset', id: String(i + 2), text: role });
  });
  const distribute = screen.getByRole<HTMLButtonElement>('button', { name: /核对并分发角色/ });
  expect(within(group).getAllByRole('radio').map(button => button.textContent)).toEqual(['0', '+1']);
  const pillLabel = adjustment === 0 ? '0' : `+${adjustment}`;
  expect(within(group).getByRole('radio', { checked: true }).textContent).toBe(pillLabel);
  expect(adapter.getSnapshot().distribution?.target?.outsider).toBe(adjustment);
  expect(distribute.disabled).toBe(false);
  if (adjustment === 0) {
    fireEvent.click(within(group).getByRole('radio', { name: '+1' }));
    act(() => { transport.receive(structuredClone(initial)); });
    expect(within(group).getByRole('radio', { checked: true }).textContent).toBe('+1');
    expect(distribute.disabled).toBe(true);
    fireEvent.click(within(group).getByRole('radio', { name: '0' }));
    expect(distribute.disabled).toBe(false);
  }
  act(() => { transport.receive(structuredClone(initial)); });
  expect(within(group).getByRole('radio', { name: pillLabel }).getAttribute('aria-checked')).toBe('true');
  expect(transport.request).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(distribute); });
  expect(transport.request.mock.calls[0]![0]).toMatchObject({ type: 'game.start', payload: { configuration: {
    script: { id: 'setup-fixture', minPlayers: 5, maxPlayers: 6 },
    rolePresets: [{ seat: 1, role: 'balloonist', outsiderAdjustment: adjustment }, ...roles.slice(1).map(role => ({ role: role.toLowerCase() }))],
  } } });
  adapter.dispose?.();
});

it('rejects a script command that carries no script', async () => {
  const adapter = start();
  const initial = live();
  initial.game = null;
  initial.room.status = 'lobby';
  initial.room.storyteller = { kind: 'ai' };
  initial.configuration = undefined;
  transport.receive(initial);
  expect(() => adapter.dispatch({ type: 'script' })).toThrow('请选择可用剧本');
  expect(transport.request).not.toHaveBeenCalled();
  adapter.dispose?.();
});

const libraryScript = { id: 'script-9', name: '鸦影镇', roles: ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'], minPlayers: 5, maxPlayers: 15 };

it('真人主持换小剧本时先缩空座，超出范围的真人座位会保留', async () => {
  const adapter = start();
  const initial = live();
  initial.game = null;
  initial.room.status = 'lobby';
  initial.room.seatCount = 7;
  initial.room.members[1]!.seat = 7;
  transport.receive(initial);
  expect(() => adapter.dispatch({ type: 'script', script: libraryScript })).toThrow(/真人座位/);
  expect(transport.request).not.toHaveBeenCalled();
  const moved = structuredClone(initial);
  moved.room.members[1]!.seat = 1;
  moved.room.version++;
  transport.receive(moved);
  await adapter.dispatch({ type: 'script', script: libraryScript });
  expect(transport.request).toHaveBeenCalledExactlyOnceWith({ type: 'room.setSeatCount', payload: { roomId: room.id, seatCount: 5 } });
  expect(adapter.getSnapshot().script).toMatchObject({ id: libraryScript.id, maxPlayers: 5 });
  adapter.dispose?.();
});

it('hands a library script to an AI-hosted room through room.setScript', async () => {
  const adapter = start();
  const initial = live();
  initial.game = null;
  initial.room.status = 'lobby';
  initial.room.storyteller = { kind: 'ai' };
  initial.configuration = undefined;
  transport.receive(initial);
  await adapter.dispatch({ type: 'script', script: libraryScript });
  expect(transport.request).toHaveBeenCalledWith({ type: 'room.setScript', payload: { roomId: room.id, script: { ...libraryScript, maxPlayers: 5 } } });
  adapter.dispose?.();
});

it('refuses a library script with a role this build does not enable', () => {
  const adapter = start();
  const initial = live();
  initial.game = null;
  initial.room.status = 'lobby';
  initial.room.storyteller = { kind: 'ai' };
  initial.configuration = undefined;
  transport.receive(initial);
  expect(() => adapter.dispatch({ type: 'script', script: { ...libraryScript, roles: [...libraryScript.roles, 'ghost-role'] } })).toThrow('该剧本含当前不可用角色');
  expect(transport.request).not.toHaveBeenCalled();
  adapter.dispose?.();
});

it('keeps a library script in the local draft, clears presets and submits it with the configuration', async () => {
  const adapter = start();
  const initial = live();
  initial.game = null;
  transport.receive(initial);
  await adapter.dispatch({ type: 'preset', id: '1', text: 'Washerwoman' });
  await adapter.dispatch({ type: 'script', script: libraryScript });
  const selected = adapter.getSnapshot();
  expect(selected.scriptId).toBe('script-9');
  expect(selected.script?.name).toBe('鸦影镇');
  expect((selected as import('../../src/features/game/model').StorytellerSnapshot).secretSeats.every(seat => !seat.presetRole)).toBe(true);
  await adapter.dispatch({ type: 'randomize' });
  await adapter.dispatch({ type: 'distribute' });
  expect(transport.request.mock.calls[0]![0].payload.configuration.script).toEqual({ ...libraryScript, maxPlayers: 5 });
  adapter.dispose?.();
});

it.each(['push', 'reload'] as const)('keeps presets on renumbered seats after an empty middle seat is removed (%s)', async mode => {
 const adapter=start(); const initial=structuredClone(networkSnapshot());
 initial.room.seatIds=Array.from({length:7},(_,i)=>`seat-${i+1}`);
 initial.room.members.find(member=>member.seat===4)!.seat=null;
 initial.roles.push({id:'baron',name:'男爵',icon:'Baron',team:'minion',enabled:true});
 initial.setup.script!.roles.push('baron');
 transport.receive(initial);
 for(const [i,role] of ['Baron','Drunk','Butler','Washerwoman','Empath','Fortuneteller','Imp'].entries()) adapter.dispatch({type:'preset',id:String(i+1),text:role});
 adapter.dispatch({type:'roleChoice',id:'2',key:'disguise',text:'Librarian'});
 const before=adapter.getSnapshot() as import('../../src/features/game/model').StorytellerSnapshot;
 let current=adapter;
 if(mode==='push') {
   await adapter.dispatch({type:'removeSeat',id:'4'});
   expect(adapter.getSnapshot()).toEqual(before);
 } else {
   adapter.dispose?.(); current=start();
 }
 const updated=structuredClone(initial);
 updated.room.seatCount=updated.setup.seatCount=6;
 updated.room.seatIds=initial.room.seatIds.filter((_,i)=>i!==3);
 updated.room.members.forEach(member=>{if(member.seat!==null && member.seat>4) member.seat--;});
 updated.room.version++;
 transport.receive(updated);
 const result=current.getSnapshot() as import('../../src/features/game/model').StorytellerSnapshot;
 expect(result.secretSeats.map(seat=>seat.presetRole)).toEqual(['Baron','Drunk','Butler','Empath','Fortuneteller','Imp']);
 expect(result.secretSeats[1]?.presetPerceivedRole).toBe('Librarian');
 expect(result.setupIssues).toEqual(expect.arrayContaining([expect.objectContaining({code:'team-count-mismatch'})]));
 expect(result.checklist.every(item=>item.done)).toBe(false);
 expect(transport.request.mock.calls.map(([request])=>request.type)).toEqual(mode==='push'?['room.removeSeat']:[]);
});

it('keeps the draft on a rejected final distribution and rechecks authoritative occupancy', async () => {
 const adapter=start();const initial=live();initial.game=null;transport.receive(initial);
 adapter.dispatch({type:'randomize'});
 const before=adapter.getSnapshot();
 transport.request.mockRejectedValueOnce(new Error('玩家已离开座位'));
 await expect(adapter.dispatch({type:'distribute'})).rejects.toThrow('玩家已离开座位');
 const changed=structuredClone(initial);changed.room.members.find(member=>member.seat===1)!.seat=null;transport.receive(changed);
 expect(adapter.getSnapshot().checklist.every(item=>item.done)).toBe(false);
 expect((adapter.getSnapshot() as import('../../src/features/game/model').StorytellerSnapshot).secretSeats).toEqual((before as import('../../src/features/game/model').StorytellerSnapshot).secretSeats);
 expect(transport.request).toHaveBeenCalledTimes(1);
});

it('restores the local draft after re-entering the room and clears it once roles are dealt', () => {
 const initial=live();initial.game=null;
 const adapter=start();transport.receive(initial);
 adapter.dispatch({type:'randomize'});adapter.dispatch({type:'time',key:'chat',value:180});
 const before=adapter.getSnapshot();adapter.dispose?.();
 const resumed=start();transport.receive(structuredClone(initial));
 expect(resumed.getSnapshot().times.chat).toBe(180);
 expect((resumed.getSnapshot() as import('../../src/features/game/model').StorytellerSnapshot).secretSeats).toEqual((before as import('../../src/features/game/model').StorytellerSnapshot).secretSeats);
 expect(transport.request).not.toHaveBeenCalled();
 transport.receive(live());
 const fresh=start();transport.receive(initial);
 expect(fresh.getSnapshot().checklist.every(item=>item.done)).toBe(false);
});

it('renders a real pre-deal setup decision with no dealt players and preserves generic requirements',async()=>{
 const adapter=start();const state=live([{kind:'storyteller',type:'choosePlayer',roleId:'fortune-teller',actorSeat:1,ownerSeat:undefined,candidates:[2,4],pairs:[],roles:[],prompt:'选择干扰项'}]);state.game!.lifecycle='starting';state.game!.players=[];
 state.configuration!.rolePresets=[{seat:1,role:'drunk',requirements:[{id:'disguise',prompt:'选择认知角色',candidates:['empath','librarian']}]}];transport.receive(state);
 expect(action(adapter).decision).toMatchObject({candidates:[2,4],prompt:'选择干扰项'});expect(adapter.getSnapshot().setupChoices[0]).toMatchObject({id:'disguise',candidates:['Empath','Librarian']});await adapter.dispatch({type:'submitAction',actionId:'d1',ids:['2']});expect(transport.request).toHaveBeenLastCalledWith({type:'decision.answer',payload:{roomId:room.id,decisionId:'d1',answer:[2]}});
});
const entry = (seq: number): JournalEntry => journalEntry(seq, { type: 'phase.changed', phase: 'day', stage: 'dawn' });
const journalIds = (adapter: ReturnType<typeof start>) => adapter.getSnapshot().journal.map(entry => entry.id);

it('pulls journal pages single-flight in delivery order and resets the cache on reveal', async () => {
  const adapter = start();
  const pending: Array<(value: unknown) => void> = [];
  const offsets: number[] = [];
  transport.request.mockImplementation((request: { type: string; payload?: { afterOffset?: number } }) => {
    if (request.type !== 'session.journal') return Promise.resolve({ accepted: true });
    offsets.push(request.payload!.afterOffset!);
    return new Promise(resolve => pending.push(resolve));
  });
  const state = live(); state.game!.journalHead = 3; transport.receive(state);
  expect(offsets).toEqual([0]); transport.receive(structuredClone(state)); expect(offsets).toEqual([0]);
  pending.shift()!({ entries: [entry(3), entry(1)], epoch: 'game:truth', head: 3, hasMore: true });
  await vi.waitFor(() => expect(offsets).toEqual([0, 2]));
  pending.shift()!({ entries: [entry(2)], epoch: 'game:truth', head: 3, hasMore: false });
  await vi.waitFor(() => expect(journalIds(adapter)).toEqual(['j3', 'j1', 'j2']));
  const sealed = structuredClone(state); sealed.game!.lifecycle = 'ended'; sealed.game!.journalEpoch = 'game:revealed'; sealed.game!.journalHead = 4;
  transport.receive(sealed); expect(journalIds(adapter)).toEqual([]);
  await vi.waitFor(() => expect(offsets).toEqual([0, 2, 0]));
  pending.shift()!({ entries: [entry(1), entry(2), entry(3), entry(4)], epoch: 'game:revealed', head: 4, hasMore: false });
  await vi.waitFor(() => expect(journalIds(adapter)).toEqual(['j1', 'j2', 'j3', 'j4']));
});

it('keeps cached entries and cursor when a lagging snapshot head falls behind the offset', async () => {
  const adapter = start(); let head = 2; const offsets: number[] = [];
  transport.request.mockImplementation((request: { type: string; payload?: { afterOffset?: number; epoch: string } }) => {
    if (request.type !== 'session.journal') return Promise.resolve({ accepted: true });
    const afterOffset = request.payload!.afterOffset!; offsets.push(afterOffset);
    return Promise.resolve({ entries: Array.from({ length: Math.max(0, head - afterOffset) }, (_, index) => entry(afterOffset + index + 1)), epoch: request.payload!.epoch, head, hasMore: false });
  });
  const state = live(); state.game!.journalHead = head; transport.receive(state);
  await vi.waitFor(() => expect(journalIds(adapter)).toEqual(['j1', 'j2']));
  head = 1;
  const behind = live(); behind.game!.journalHead = head; transport.receive(behind);
  expect(offsets).toEqual([0]);
  expect(journalIds(adapter)).toEqual(['j1', 'j2']);
});

it('surfaces log failures only while connected', async () => {
  const adapter = start();
  transport.request.mockImplementation((request: { type: string }) => request.type === 'session.journal'
    ? Promise.reject(new Error('日志同步失败'))
    : Promise.resolve({ accepted: true }));
  const state = live(); state.game!.journalHead = 1;
  transport.status('disconnected');
  transport.receive(state);
  expect(adapter.getSnapshot().network.error).toBeUndefined();
  transport.status('connected');
  await vi.waitFor(() => expect(adapter.getSnapshot().network.error).toBe('日志同步失败'));
  transport.status('disconnected');
  expect(adapter.getSnapshot().network.error).toBeUndefined();
});

it('disposes the active adapter and notifies its owner when membership is removed',()=>{const removed=vi.fn();const adapter=createRemoteAdapter(room,removed);adapter.subscribe(()=>{});transport.removed('kicked');expect(transport.dispose).toHaveBeenCalledOnce();expect(removed).toHaveBeenCalledWith('kicked');});
it('preserves falsy private receipt values without disclosing other roles',async()=>{
  const adapter=start(true); const state=live([],true);
  serveJournal([
    journalEntry(1, { type: 'information.received', recipientSeat: 1, channel: 'ability', actualMessage: { type: 'evilNeighborCount', count: 0 } }),
    journalEntry(2, { type: 'information.received', recipientSeat: 1, channel: 'ability', actualMessage: { type: 'demonAmongTwo', yes: false, players: [{ seat: 2 }, { seat: 3 }] } }),
  ]); state.game!.journalHead=2; transport.receive(state);
  await vi.waitFor(()=>expect(adapter.getSnapshot().nightInformation?.map(info=>info.value)).toEqual([0,false]));
  expect(adapter.getSnapshot()).not.toHaveProperty('secretSeats'); adapter.dispose?.();
});

it('erases authorized grimoire content on disposal as well as disconnect',()=>{
 const adapter=start(true); const data=live([],true);
 data.game!.grimoire={state:'viewing',id:'grant-one',actorSeat:1,players:[{seat:1,role:'spy',alignment:'evil',alive:true,drunk:false,poisoned:false,perceivedRole:null,deadVoteAvailable:true}]};
 transport.receive(data); expect(adapter.getSnapshot().grimoire?.players).toHaveLength(1);
 adapter.dispose?.(); expect(adapter.getSnapshot().grimoire).toBeUndefined();
});
it('restores the server Butler latch after reconnect even while the master hand is down', () => {
 const adapter=start(true); const data=live([],true);
 data.game!.phase='day'; data.game!.busy=false;
 data.game!.self!.role='butler';
 data.game!.voting={threshold:3,id:'v1',nominator:3,nominee:5,order:[1,2,3,4,5],cursor:0,deadline:10000,ballots:[{seat:2,raised:false}]};
 data.game!.butlerVote={master:2,unlocked:true};
 transport.receive(data);
 expect(adapter.getSnapshot().butlerVote).toEqual({master:'2',unlocked:true});
 transport.status('disconnected'); transport.status('connected'); transport.receive(data);
 expect(adapter.getSnapshot().butlerVote).toEqual({master:'2',unlocked:true});
 const next={...data,game:{...data.game!,voting:{...data.game!.voting!,id:'v2'},butlerVote:{master:2,unlocked:false}}};
 transport.receive(next);
 expect(adapter.getSnapshot().butlerVote).toEqual({master:'2',unlocked:false});
 transport.receive({...data,game:{...data.game!,butlerVote:undefined,self:{seat:1,role:'monk',alignment:'good'}}});
 expect(adapter.getSnapshot().butlerVote).toBeUndefined(); adapter.dispose?.();
});

it('routes nested Ravenkeeper choice and storyteller information past the running demon summary', async()=>{
 const adapter=start();const data=live([{id:'raven-choice',kind:'choose',ownerSeat:1,actorSeat:1,roleId:'ravenkeeper',type:'choosePlayer',min:1,max:1,candidates:[2,3],pairs:[],roles:[]}]);
 data.game!.actions=[{id:'demon-running',night:1,actorSeat:5,roleId:'imp',state:'running',targets:[1],roleTargets:[]},{id:'raven-nested',night:1,actorSeat:1,roleId:'ravenkeeper',state:'choosing',targets:[],roleTargets:[]}];
 transport.receive(data);
 const props={room,snapshot:adapter.getSnapshot(),send:(command:Parameters<typeof adapter.dispatch>[0])=>{void adapter.dispatch(command);return true;},begin:(request:{complete:(ids:string[])=>void})=>request.complete(['3']),now:0,confirm:()=>{}};
 const view=render(createElement(DecisionsPanel,props));
 expect(screen.getByRole('region',{name:'说书人行动队列'})).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'选择一名玩家'}));
 expect(transport.request).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'确认选择'}));
 await vi.waitFor(()=>expect(transport.request).toHaveBeenLastCalledWith({type:'decision.answer',payload:{roomId:room.id,decisionId:'raven-choice',answer:[3]}}));
 await vi.waitFor(()=>expect(adapter.getSnapshot().network.busy).toBe(false));
 const value={type:'playerRole',player:{seat:3},role:'investigator'};
 const next=live([{id:'raven-info',actorSeat:1,roleId:'ravenkeeper',type:'information',information:{type:'information',shape:'role',field:'role',editable:false,roles:['investigator'],targets:[3],value}}]);
 next.game!.actions=[data.game!.actions[0]!,{...data.game!.actions[1]!,state:'submitted',targets:[3]}];
 act(()=>transport.receive(next));view.rerender(createElement(DecisionsPanel,{...props,snapshot:adapter.getSnapshot()}));
 fireEvent.click(screen.getByRole('button',{name:'确认发送'}));
 await vi.waitFor(()=>expect(transport.request).toHaveBeenLastCalledWith({type:'decision.answer',payload:{roomId:room.id,decisionId:'raven-info',answer:value}}));
});

it('reconciles pair drafts on same-ID role and player changes and retains them while answerability pauses',()=>{
 const adapter=start();transport.receive(live([{}]));
 adapter.dispatch({type:'selectInformation',actionId:'d1',key:'player1',id:'2'});
 adapter.dispatch({type:'selectInformation',actionId:'d1',key:'player2',id:'4'});
 adapter.dispatch({type:'selectInformation',actionId:'d1',key:'role',id:'Librarian'});
 transport.receive(live([{pairs:[{first:2,second:4,roles:['investigator']}]}]));
 expect(action(adapter).informationChoice).toMatchObject({players:['2','4'],roleId:null,ready:false});
 expect(action(adapter).draftNotice).toMatch(/可选范围已更新/);
 render(createElement(DecisionsPanel,{room,snapshot:adapter.getSnapshot(),send:()=>true,begin:()=>{},now:0,confirm:()=>{}}));
  expect(screen.queryByText(/可选范围已更新/)).toBeNull();
  expect(adapter.getSnapshot().draftNotices).toEqual([{ actionId: 'd1', version: 1, message: '可选范围已更新，已清除失效的选择。' }]);
 expect(action(adapter).informationChoice!.eligiblePlayers[0]).toContain('2');
 adapter.dispatch({type:'selectInformation',actionId:'d1',key:'role',id:'Investigator'});
 transport.receive(live([{pairs:[{first:2,second:3,roles:['investigator']}]}]));
 expect(action(adapter).informationChoice).toMatchObject({players:['2',null],roleId:'Investigator',ready:false});
 adapter.dispatch({type:'selectInformation',actionId:'d1',key:'player2',id:'3'});
 expect(action(adapter).informationChoice!.ready).toBe(true);
 transport.receive(live([{canAnswer:false,pairs:[{first:2,second:3,roles:['investigator']}]}]));
 transport.receive(live([{canAnswer:true,pairs:[{first:2,second:3,roles:['investigator']}]}]));
 expect(action(adapter).informationChoice).toMatchObject({players:['2','3'],roleId:'Investigator',ready:true});
});

it('revalidates a failed bluff selection and retains the accepted choice across control updates',async()=>{
 const adapter=start();const data=live([{type:'bluffs',roles:['chef','empath','fortune-teller'],min:3,max:3,pairs:[]}]);transport.receive(data);
 transport.request.mockRejectedValueOnce(new Error('发送失败'));
 await expect(adapter.dispatch({type:'submitAction',actionId:'d1',roleIds:['Chef','Empath','Fortuneteller']})).rejects.toThrow('发送失败');
 const changed=live([{type:'bluffs',roles:['chef','empath','monk'],min:3,max:3,pairs:[]}]);transport.receive(changed);
 expect(action(adapter)).toMatchObject({stage:'choose',roleTargets:['Chef','Empath'],draftNotice:expect.stringMatching(/可选范围已更新/)});
 const props={room,snapshot:adapter.getSnapshot(),send:(command:Parameters<typeof adapter.dispatch>[0])=>{void adapter.dispatch(command);return true;},begin:(request:{complete:(ids:string[])=>void})=>request.complete(['Chef','Empath','Monk']),now:0,confirm:()=>{}};
  render(createElement(DecisionsPanel,props));expect(screen.queryByText(/可选范围已更新/)).toBeNull();
  expect(adapter.getSnapshot().draftNotices).toEqual([{ actionId: 'd1', version: 1, message: '可选范围已更新，已清除失效的选择。' }]);
 const picker=screen.getByRole('button',{name:'选择 3 个角色',description:/厨师.*共情者/});
 expect(screen.queryByRole('button',{name:'发送信息'})).toBeNull();
 fireEvent.click(picker);expect(action(adapter).stage).toBe('choose');fireEvent.click(screen.getByRole('button',{name:'确认发送'}));expect(action(adapter).stage).toBe('decision');
 transport.receive(live([{type:'bluffs',canAnswer:false,roles:['chef','empath','monk'],min:3,max:3,pairs:[]}]));
 transport.receive(changed);expect(action(adapter)).toMatchObject({stage:'decision',roleTargets:['Chef','Empath','Monk']});
});

it('recovers server history on a fresh adapter and excludes other replay learns from my receipts', async () => {
  const adapter = start(true); const data = live([], true);
  data.game!.actions = [{ id: 'game:1:0', night: 1, actorSeat: 1, roleId: 'washerwoman', state: 'completed', targets: [3], roleTargets: [] }];
  data.game!.lifecycle = 'ended'; data.game!.self!.role = 'imp';
  serveJournal([
    journalEntry(1, {type:'information.received',recipientSeat:1,displayRole:'washerwoman',channel:'ability',actualMessage:{type:'evilNeighborPairs',count:0}}),
    journalEntry(2, {type:'information.received',recipientSeat:2,displayRole:'empath',channel:'ability',actualMessage:{type:'evilNeighborCount',count:2}}),
  ]); data.game!.journalHead = 2; transport.receive(data);
  await vi.waitFor(() => expect(adapter.getSnapshot().journal).toHaveLength(2));
  expect(adapter.getSnapshot().myAction?.targets).toEqual(['3']);
  expect(adapter.getSnapshot().nightInformation).toHaveLength(1);
  expect(adapter.getSnapshot().nightInformation![0]).toMatchObject({ sourceRoleId: 'Washerwoman', value: 0 });
  adapter.dispose?.();
});
it('keeps a submitted network choice in one result card while awaiting its effect and after daybreak', async () => {
  const adapter = start(true);
  const data = live([{ id: 'pick', kind: 'choose', ownerSeat: 1, roleId: 'ravenkeeper', type: 'choosePlayer',
    min: 1, max: 1, candidates: [2, 3], pairs: [], roles: [] }], true);
  data.game!.self!.role = 'ravenkeeper';
  data.game!.players[0]!.alive = false;
  transport.receive(data);
  const props = { room: { ...room, viewer: 'player' as const }, now: 0,
    begin: (request: { complete(ids: string[]): void }) => request.complete(['3']),
    send: (command: Parameters<typeof adapter.dispatch>[0]) => { void adapter.dispatch(command); return true; } };
  const panel = () => createElement(MyRolePanel, { ...props, snapshot: adapter.getSnapshot() });
  const view = render(panel());
  fireEvent.click(screen.getByRole('button', { name: '选择一名玩家' }));
  fireEvent.click(screen.getByRole('button', { name: '确认选择' }));
  expect(transport.request).toHaveBeenCalledWith({ type: 'decision.answer', payload: { roomId: room.id, decisionId: 'pick', answer: [3] } });
  await vi.waitFor(() => expect(adapter.getSnapshot().network.busy).toBe(false));
  view.rerender(panel());
  expect(screen.getByRole('region', { name: '已提交选择' }).textContent).toContain('玩家3');
  data.game!.decisions = [];
  data.game!.actions = [{ id: 'summary', night: 1, actorSeat: 1, roleId: 'ravenkeeper', state: 'submitted', targets: [3], roleTargets: [] }];
  transport.receive(data);
  view.rerender(panel());
  expect(screen.getByRole('status').textContent).toBe('已提交');
  expect(screen.getByRole('region', { name: '已提交选择' }).textContent).toContain('玩家3');
  data.game!.actions[0]!.state = 'received';
  transport.receive(data);
  view.rerender(panel());
  expect(screen.getByRole('status').textContent).toBe('已提交');
  data.game!.phase = 'day'; data.game!.dayNumber = 1;
  transport.receive(data);
  view.rerender(panel());
  expect(screen.getAllByText('守鸦人').length).toBeGreaterThan(0);
  expect(screen.getByRole('region', { name: '已提交选择' }).textContent).toContain('玩家3');
  adapter.dispose?.();
});
it('restores the server queue on reconnect and does not label disconnect as a pause', () => {
  const adapter = start(); const data = live();
  data.game!.actions = [{ id: 'game:1:0', night: 1, actorSeat: 1, roleId: 'washerwoman', state: 'completed', targets: [3], roleTargets: [] },
    { id: 'game:1:1', night: 1, actorSeat: 2, roleId: 'librarian', state: 'queued', targets: [], roleTargets: [] }];
  transport.receive(data); transport.status('disconnected');
  const snapshot = adapter.getSnapshot();
  expect(isStoryteller(snapshot) && snapshot.queue.map(item => item.status)).toEqual(['done', 'waiting']);
  expect(snapshot.paused).toBe(false);
});

it('hides first-night Drunk initialization and inserted entries from the storyteller queue', () => {
  const adapter = start(); const data = live();
  data.game!.actions = [
    { id: 'drunk-initialize', night: 1, actorSeat: 1, roleId: 'drunk', state: 'completed', targets: [], roleTargets: [] },
    { id: 'poison', night: 1, actorSeat: 4, roleId: 'poisoner', state: 'queued', targets: [], roleTargets: [] },
    { id: 'drunk-inserted', night: 1, actorSeat: 1, roleId: 'drunk', state: 'queued', targets: [], roleTargets: [] },
  ];
  transport.receive(data);
  const snapshot = adapter.getSnapshot();
  expect(isStoryteller(snapshot) && snapshot.queue.map(item => item.id)).toEqual(['poison']);
  render(createElement(DecisionsPanel, { room, snapshot, send: () => true, begin: () => {}, now: 0, confirm: () => {} }));
  expect(screen.getAllByRole('tab')).toHaveLength(2);
  expect(screen.getByRole('tab', { name: '黎明结算' })).toBeTruthy();
  expect(screen.queryByText('酒鬼')).toBeNull();
});

it('keeps a Drunk simulated decision in its original queue position without showing internal entries', async () => {
  const adapter = start();
  const data = live([{ roleId: 'drunk', reference: { reason: 'malady', truth: { type: 'twoPlayersOneRole' } },
    presentation: { actionId: 'simulated-librarian', groupId: 'drunk-inserted', stepIndex: 0 } }]);
  data.game!.players[0]!.role = 'drunk';
  data.game!.actions = [
    { id: 'drunk-initialize', night: 1, actorSeat: 1, roleId: 'drunk', state: 'completed', targets: [], roleTargets: [] },
    { id: 'poison', night: 1, actorSeat: 4, roleId: 'poisoner', state: 'completed', targets: [2], roleTargets: [] },
    { id: 'drunk-inserted', night: 1, actorSeat: 1, roleId: 'drunk', state: 'running', targets: [], roleTargets: [] },
    { id: 'investigate', night: 1, actorSeat: 3, roleId: 'investigator', state: 'queued', targets: [], roleTargets: [] },
  ];
  serveJournal([journalEntry(1, { type: 'information.received', recipientSeat: 1, channel: 'setup', displayRole: 'librarian', actualMessage: { type: 'identity', role: 'librarian', alignment: 'good' } })]);
  data.game!.journalHead = 1;
  transport.receive(data);
  await vi.waitFor(() => expect(action(adapter).roleId).toBe('Librarian'));
  const snapshot = adapter.getSnapshot();
  expect(isStoryteller(snapshot) && snapshot.queue.map(item => [item.id, item.roleId, item.status])).toEqual([
    ['poison', 'Poisoner', 'done'], ['d1', 'Librarian', 'active'], ['investigate', 'Investigator', 'waiting'],
  ]);
  await adapter.dispatch({ type: 'selectInformation', actionId: 'd1', key: 'player1', id: '2' });
  expect(action(adapter).informationChoice?.players[0]).toBe('2');
});

it('keeps the active decision in scheduler order and restores its submitted targets',()=>{
 const adapter=start();const data=live([{type:'confirmation',actorSeat:1,reference:{action:'protect',targets:[3]},presentation:{actionId:'protect-action',groupId:'first',stepIndex:0}}]);
 data.game!.actions=[{id:'first',night:1,actorSeat:1,roleId:'washerwoman',state:'submitted',targets:[3],roleTargets:[]},{id:'later',night:1,actorSeat:2,roleId:'librarian',state:'queued',targets:[],roleTargets:[]}];
 transport.receive(data);const snapshot=adapter.getSnapshot();
 expect(isStoryteller(snapshot)&&snapshot.queue.map(item=>item.actorId)).toEqual(['1','2']);
 expect(action(adapter).targets).toEqual(['3']);
});
it('renders authoritative tied and invalidated vote outcomes and public Slayer results', async () => {
  const adapter = start(true); const data = live([], true);
  const entries: JournalEntry[] = [
    journalEntry(1,{type:'vote.settled',nominator:1,nominee:2,votes:3,threshold:3,tied:true,invalidated:false,result:'rejected'}),
    journalEntry(2,{type:'vote.settled',nominator:1,nominee:3,votes:0,threshold:3,tied:false,invalidated:true,result:'rejected'}),
    journalEntry(3,{type:'declaration.resolved',actor:1,ability:'slayer',target:2,intentId:'ceremony',died:false}),
  ];
  serveJournal(entries); data.game!.journalHead = entries.length; transport.receive(data);
  await vi.waitFor(() => expect(adapter.getSnapshot().journal).toHaveLength(3));
  expect(renderJournalEntry(adapter.getSnapshot().journal[0]!)).toContain('平票');
  expect(renderJournalEntry(adapter.getSnapshot().journal[1]!)).toContain('作废');
  expect(renderJournalEntry(adapter.getSnapshot().journal[2]!)).toBe('没有发生任何事。');
  expect(adapter.getSnapshot().journal[2]!.audience).toEqual({kind:'public'});
  adapter.dispose?.();
});

it('renders the Saint server verdict as a Chinese result without predicting it before settlement', () => {
  const adapter = start(true); const data = live([], true);
  transport.receive(data); expect(adapter.getSnapshot().winnerReason).toBeUndefined();
  data.game!.lifecycle = 'ended'; data.game!.verdict = { winner: 'evil', reason: 'saint-executed' };
  transport.receive(data); expect(adapter.getSnapshot().winnerReason).toBe('圣徒因处决死亡，其阵营落败'); adapter.dispose?.();
});

it.each(['good', 'evil'] as const)('keeps the Mastermind execution explanation consistent with the authoritative %s winner', winner => {
  const adapter = start(true); const data = live([], true);
  data.game!.lifecycle = 'ended';
  data.game!.verdict = { winner, reason: 'mastermind-execution' };
  transport.receive(data);
  const snapshot = adapter.getSnapshot();
  expect(snapshot.winner).toBe(winner);
  expect(snapshot.winnerReason).toContain('被处决者的阵营落败');
  expect(snapshot.winnerReason).not.toContain(`${winner === 'good' ? '邪恶' : '善良'}阵营获胜`);
  adapter.dispose?.();
});

it('restores owner declaration completions across reconnect independently of the newest public result', () => {
 const adapter=start(true); const data=live([],true);
 data.game!.phase='day'; data.game!.busy=false;
 data.game!.self!.completedDeclarationIntents=['my-completed-intent'];
 data.game!.declarationResult={actor:2,ability:'slayer',target:3,intentId:'newer-other-intent',text:'没有发生任何事'};
 transport.status('disconnected'); transport.status('connected'); transport.receive(data);
 expect(adapter.getSnapshot().completedDeclarationIntents).toEqual(['my-completed-intent']);
 expect(adapter.getSnapshot().declarationResult?.actor).toBe(2);
 transport.receive({...data,game:{...data.game!,id:'next-game',self:{...data.game!.self!,completedDeclarationIntents:[]}}});
 expect(adapter.getSnapshot().completedDeclarationIntents).toEqual([]); adapter.dispose?.();
});

it.each([false,true])('gives private grimoire facts readable own-log and dawn-summary labels (player=%s)',async player=>{
 const adapter=start(player);const data=live([],player);
 const events=['authorized','opened','collapsed','ended'] as const;
 serveJournal(events.map((state,i)=>journalEntry(i+1,{type:'grimoire.display',recipientSeat:1,state})));
 data.game!.journalHead=4;transport.receive(data);
 await vi.waitFor(()=>expect(adapter.getSnapshot().journal).toHaveLength(4));
 expect(adapter.getSnapshot().journal.map(entry=>renderJournalEntry(entry))).toEqual(['魔典展示已获批准，等待主动查看。','已打开魔典。','已收起魔典，可在授权期间再次查看。','本次魔典展示已结束。']);
 expect(adapter.getSnapshot().journal.every(entry=>entry.audience.kind==='seat' && entry.category==='ability')).toBe(true);
 if(player) expect(personalJournalEntries(adapter.getSnapshot().journal,1)).toHaveLength(4);
 adapter.dispose?.();
});

it('rotates the room key for the host in the lobby without trimming it', async () => {
  const adapter = start();
  const lobby = live(); lobby.room.status = 'lobby'; lobby.game = null; transport.receive(lobby);
  await adapter.dispatch({ type: 'setRoomKey', text: 'Next-27' });
  expect(transport.request).toHaveBeenCalledWith({ type: 'room.setKey', payload: { roomId: room.id, roomKey: 'Next-27' } });
  expect(() => adapter.dispatch({ type: 'setRoomKey' })).toThrow('房间密钥');
  await adapter.dispatch({ type: 'setRoomKey', removeKey: true });
  expect(transport.request).toHaveBeenCalledWith({ type: 'room.setKey', payload: { roomId: room.id, roomKey: null } });
  adapter.dispose?.();
});

it('rejects room key rotation from non-hosts, during play and with invalid keys', () => {
  const player = start(true);
  const lobby = live(); lobby.room.status = 'lobby'; lobby.game = null; transport.receive(lobby);
  expect(() => player.dispatch({ type: 'setRoomKey', text: 'Next-27' })).toThrow('仅房主可以修改房间密钥');
  player.dispose?.();

  const host = start();
  transport.receive(live());
  expect(() => host.dispatch({ type: 'setRoomKey', text: 'Next-27' })).toThrow('仅可在准备阶段修改房间密钥');

  const lobbyHost = start();
  const open = live(); open.room.status = 'lobby'; open.game = null; transport.receive(open);
  expect(() => lobbyHost.dispatch({ type: 'setRoomKey', text: ' Next-27 ' })).toThrow('房间密钥需为 4–16 位字母、数字或常用符号');

  const offline = start();
  const offlineLobby = live(); offlineLobby.room.status = 'lobby'; offlineLobby.game = null; transport.receive(offlineLobby);
  transport.status('disconnected');
  expect(() => offline.dispatch({ type: 'setRoomKey', text: 'Next-27' })).toThrow('尚未连接房间，请等待恢复最新状态');

  expect(transport.request).not.toHaveBeenCalled();
  offline.dispose?.();
  host.dispose?.();
  lobbyHost.dispose?.();
});
