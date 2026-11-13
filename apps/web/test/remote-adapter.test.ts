// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DecisionsPanel } from '../src/features/game/GamePanels';
import type { DecisionDto, LogDto, SnapshotDto } from '@ticktale/protocol';
import type { RoomEntry } from '../src/shared/types';
import { setup, networkSnapshot } from './fixtures/snapshots';
import { isStoryteller } from '../src/features/game/model';

const transport = vi.hoisted(() => ({ request: vi.fn(), dispose: vi.fn(), receive: (_: SnapshotDto) => {}, status: (_: 'connecting'|'connected'|'disconnected') => {}, removed:(_reason: 'kicked'|'closed')=>{} }));
vi.mock('../src/shared/network', () => ({ Connection: class {
  constructor(_room: string, receive: typeof transport.receive, status: typeof transport.status, _error:(message:string)=>void, removed:(reason:'kicked'|'closed')=>void) { transport.receive = receive; transport.status = status; transport.removed=removed; }
  request = transport.request;
  dispose = transport.dispose;
} }));
import { createRemoteAdapter } from '../src/features/game/remoteAdapter';
afterEach(cleanup);

const room: RoomEntry = { id:'remote-room',title:'真实房间',viewer:'storyteller',mode:'created',profile:{id:'host',username:'host',displayName:'说书人',email:'',createdAt:1} };
const roles = ['washerwoman','librarian','investigator','poisoner','imp'].map(id=>({id,name:id,icon:id[0]!.toUpperCase()+id.slice(1),team:id==='imp'?'demon':id==='poisoner'?'minion':'townsfolk',enabled:true}));
function live(decisions: Partial<DecisionDto>[] = [], player = false): SnapshotDto {
  return {
    room:{id:room.id,title:room.title,status:'playing',hostId:'host',storytellerId:'host',seatCount:5,memberLimit:12,version:1,createdAt:1,updatedAt:1,spectatorVisibility:'public',members:[{accountId:'host',displayName:'说书人',seat:null,joinedAt:1},...roles.map((_role,i)=>({accountId:`p${i+1}`,displayName:`玩家${i+1}`,seat:i+1,joinedAt:1}))]},
    roles,serverTime:1000,setup,configuration:{...setup,rolePresets:[],pendingChoices:[]},
    game:{actions:[],id:'game',lifecycle:'running',busy:true,phase:'night',dayNumber:0,players:roles.map((role,i)=>({seat:i+1,alive:true,...(!player?{role:role.id,alignment:i<3?'good':'evil'}:{})})),...(player?{self:{seat:1,role:'washerwoman',alignment:'good'}}:{}),logHead:0,decisions:decisions.map(decision=>({id:'d1',kind:'storyteller',type:'pairInformation',prompt:'组合信息',canAnswer:true,candidates:[2,3,4],roles:['librarian','investigator'],min:1,max:1,pairs:[{first:2,second:4,roles:['librarian']},{first:3,second:4,roles:['investigator']}],allowNone:false,actorSeat:1,roleId:'washerwoman',...decision})),voting:null,nominations:[],pendingExecution:null,executionResolved:false,verdict:null},
  } as SnapshotDto;
}
beforeEach(()=>{sessionStorage.clear();transport.request.mockReset().mockResolvedValue({accepted:true});transport.dispose.mockReset();});
function start(player=false) {
  const adapter=createRemoteAdapter(player?{...room,viewer:'player',profile:{...room.profile,id:'p1'}}:room);
  adapter.subscribe(()=>{});
  transport.status('connected');
  return adapter;
}
function action(adapter: ReturnType<typeof start>) { const snapshot=adapter.getSnapshot(); return isStoryteller(snapshot)?snapshot.queue.find(item=>item.status==='active')!:snapshot.myAction!; }
function serveLogs(entries: LogDto[], head = entries.length) {
  transport.request.mockImplementation((request: { type: string; payload?: { afterOffset?: number } }) => {
    if (request.type !== 'session.log') return Promise.resolve({ accepted: true });
    const afterOffset = request.payload?.afterOffset ?? 0;
    return Promise.resolve({ entries: entries.slice(afterOffset), head, hasMore: false });
  });
}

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
 data.game!.voting={id:'v1',nominator:3,nominee:5,order:[1,2,3,4,5],cursor:0,deadline:10000,ballots:[{seat:2,raised:false}]};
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
 expect(screen.getByText('夜晚行动队列')).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'选择一名玩家'}));fireEvent.click(screen.getByRole('button',{name:'提交选择'}));
 await vi.waitFor(()=>expect(transport.request).toHaveBeenLastCalledWith({type:'decision.answer',payload:{roomId:room.id,decisionId:'raven-choice',answer:[3]}}));
 await vi.waitFor(()=>expect(adapter.getSnapshot().network.busy).toBe(false));
 const value={type:'playerRole',player:{seat:3,alive:false},role:'investigator'};
 const next=live([{id:'raven-info',actorSeat:1,roleId:'ravenkeeper',type:'information',information:{type:'information',shape:'role',field:'role',editable:false,roles:['investigator'],targets:[3],value}}]);
 next.game!.actions=[data.game!.actions[0]!,{...data.game!.actions[1]!,state:'submitted',targets:[3]}];
 act(()=>transport.receive(next));view.rerender(createElement(DecisionsPanel,{...props,snapshot:adapter.getSnapshot()}));
 fireEvent.click(screen.getByRole('button',{name:'发送信息'}));
 await vi.waitFor(()=>expect(transport.request).toHaveBeenLastCalledWith({type:'decision.answer',payload:{roomId:room.id,decisionId:'raven-info',answer:value}}));
});

it('reconciles pair drafts on same-ID role and player changes and revoked permission',()=>{
 const adapter=start();transport.receive(live([{}]));
 adapter.dispatch({type:'selectInformation',actionId:'d1',key:'player1',id:'2'});
 adapter.dispatch({type:'selectInformation',actionId:'d1',key:'player2',id:'4'});
 adapter.dispatch({type:'selectInformation',actionId:'d1',key:'role',id:'Librarian'});
 transport.receive(live([{pairs:[{first:2,second:4,roles:['investigator']}]}]));
 expect(action(adapter).informationChoice).toMatchObject({players:['2','4'],roleId:null,ready:false});
 expect(action(adapter).draftNotice).toMatch(/可选范围已更新/);
 render(createElement(DecisionsPanel,{room,snapshot:adapter.getSnapshot(),send:()=>true,begin:()=>{},now:0,confirm:()=>{}}));
 expect(screen.getByRole('status').textContent).toMatch(/可选范围已更新/);
 expect(action(adapter).informationChoice!.eligiblePlayers[0]).toContain('2');
 adapter.dispatch({type:'selectInformation',actionId:'d1',key:'role',id:'Investigator'});
 transport.receive(live([{pairs:[{first:2,second:3,roles:['investigator']}]}]));
 expect(action(adapter).informationChoice).toMatchObject({players:['2',null],roleId:'Investigator',ready:false});
 adapter.dispatch({type:'selectInformation',actionId:'d1',key:'player2',id:'3'});
 expect(action(adapter).informationChoice!.ready).toBe(true);
 transport.receive(live([{canAnswer:false,pairs:[{first:2,second:3,roles:['investigator']}]}]));
 transport.receive(live([{canAnswer:true,pairs:[{first:2,second:3,roles:['investigator']}]}]));
 expect(action(adapter).informationChoice).toMatchObject({players:[null,null],roleId:null,ready:false});
});

it('returns an invalid same-ID bluff preview to selection while preserving valid picks',()=>{
 const adapter=start();const data=live([{type:'bluffs',roles:['chef','empath','fortune-teller'],min:3,max:3,pairs:[]}]);transport.receive(data);
 adapter.dispatch({type:'submitAction',actionId:'d1',roleIds:['Chef','Empath','Fortuneteller']});expect(action(adapter).stage).toBe('decision');
 const changed=live([{type:'bluffs',roles:['chef','empath','monk'],min:3,max:3,pairs:[]}]);transport.receive(changed);
 expect(action(adapter)).toMatchObject({stage:'choose',roleTargets:['Chef','Empath'],draftNotice:expect.stringMatching(/可选范围已更新/)});
 const props={room,snapshot:adapter.getSnapshot(),send:(command:Parameters<typeof adapter.dispatch>[0])=>{void adapter.dispatch(command);return true;},begin:(request:{complete:(ids:string[])=>void})=>request.complete(['Chef','Empath','Monk']),now:0,confirm:()=>{}};
 render(createElement(DecisionsPanel,props));expect(screen.getByRole('status').textContent).toMatch(/可选范围已更新/);
 const picker=screen.getByRole('button',{name:'厨师、共情者'});
 expect(screen.queryByRole('button',{name:'发送信息'})).toBeNull();
 fireEvent.click(picker);fireEvent.click(screen.getByRole('button',{name:'确认选择'}));expect(action(adapter).stage).toBe('decision');
 transport.receive(live([{type:'bluffs',canAnswer:false,roles:['chef','empath','monk'],min:3,max:3,pairs:[]}]));
 transport.receive(changed);expect(action(adapter)).toMatchObject({stage:'choose',roleTargets:[]});
});

it('recovers server history on a fresh adapter and excludes other replay learns from my receipts', async () => {
  const adapter = start(true); const data = live([], true);
  data.game!.actions = [{ id: 'game:1:0', night: 1, actorSeat: 1, roleId: 'washerwoman', state: 'completed', targets: [3], roleTargets: [] }];
  data.game!.lifecycle = 'ended'; data.game!.self!.role = 'imp';
  serveLogs([
    { seq: 1, day: 0, phase: 'night', type: 'learn', sourceSeat: 1, recipientSeat: 1, sourceRoleId: 'washerwoman', data: { type: 'evilNeighborPairs', count: 0 } },
    { seq: 2, day: 0, phase: 'night', type: 'learn', sourceSeat: 2, recipientSeat: 2, sourceRoleId: 'empath', data: { type: 'evilNeighborCount', count: 2 } },
  ]); data.game!.logHead = 2; transport.receive(data);
  await vi.waitFor(() => expect(adapter.getSnapshot().logs).toHaveLength(2));
  expect(adapter.getSnapshot().myAction?.targets).toEqual(['3']);
  expect(adapter.getSnapshot().nightInformation).toHaveLength(1);
  expect(adapter.getSnapshot().nightInformation![0]).toMatchObject({ sourceRoleId: 'Washerwoman', value: 0 });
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
it('keeps the active decision in scheduler order and restores its submitted targets',()=>{
 const adapter=start();const data=live([{type:'confirmation',actorSeat:1,reference:{action:'protect',targets:[3]}}]);
 data.game!.actions=[{id:'first',night:1,actorSeat:1,roleId:'washerwoman',state:'submitted',targets:[3],roleTargets:[]},{id:'later',night:1,actorSeat:2,roleId:'librarian',state:'queued',targets:[],roleTargets:[]}];
 transport.receive(data);const snapshot=adapter.getSnapshot();
 expect(isStoryteller(snapshot)&&snapshot.queue.map(item=>item.actorId)).toEqual(['1','2']);
 expect(action(adapter).targets).toEqual(['3']);
});

it('derives preparation checks locally and edits clocks without asking the server', async () => {
  const adapter = start(); const data = live(); data.game = null;
  data.setup.times = { night: 30, chat: 120, nomination: 20, debate: 45, vote: 10 };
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
  serveLogs([{ seq: 1, day: 0, phase: 'night', type: 'drunkDisguise', sourceSeat: 1, data: { role: 'librarian' } }]);
  snapshot.game!.players[0]!.role = 'drunk';
  snapshot.game!.logHead = 1;
  transport.receive(snapshot);
  await vi.waitFor(() => expect(action(adapter)).toMatchObject({ roleId: 'Librarian', canAdjust: true }));
  transport.receive(live([{ type: 'choosePlayer', roleId: 'fortuneteller', min: 1, max: 1, pairs: [] }]));
  expect(action(adapter).setup).toBe('redHerring');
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
  expect(transport.request).toHaveBeenLastCalledWith({type:'decision.answer',payload:{roomId:room.id,decisionId:'d1',answer:{type:'twoPlayersOneRole',players:[{seat:4,alive:true},{seat:2,alive:true}],role:'librarian'}}});
  expect(()=>adapter.dispatch({type:'resolve',actionId:'stale'})).toThrow();
});

it('keeps player choices owned, preserves private information receipts, and never sends ticks', async()=>{
  const host=start();transport.receive(live([{type:'choosePlayer',kind:'choose',ownerSeat:4,actorSeat:4,roleId:'poisoner',canAnswer:false,candidates:[1,2,3,4,5],pairs:[],roles:[]}])) ;
  expect(action(host)).toMatchObject({roleId:'Poisoner',stage:'choose',status:'active',canAnswer:false});
  expect(()=>host.dispatch({type:'submitAction',ids:['1']})).toThrow();
  const player=start(true);const snapshot=live([{type:'choosePlayer',kind:'choose',ownerSeat:1,canAnswer:true,candidates:[2],min:1,max:1,pairs:[],roles:[]}],true);transport.receive(snapshot);
  await player.dispatch({type:'submitAction',ids:['2'],roleIds:[]});
  expect(transport.request).toHaveBeenLastCalledWith({type:'decision.answer',payload:{roomId:room.id,decisionId:'d1',answer:[2]}});
  serveLogs([{seq:1,day:0,phase:'night',type:'learn',sourceSeat:1,sourceRoleId:'washerwoman',recipientSeat:1,data:{type:'twoPlayersOneRole',players:[{seat:2,alive:true},{seat:4,alive:true}],role:'librarian'}}]);
  snapshot.game!.decisions=[];snapshot.game!.logHead=1;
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

it('lets the storyteller answer a storyteller-owned successor choice without impersonating a player', async()=>{
  const adapter=start();transport.receive(live([{type:'choosePlayer',kind:'storyteller',actorSeat:5,roleId:'imp',ownerSeat:undefined,canAnswer:true,candidates:[4],pairs:[],roles:[]}]));
  expect(action(adapter)).toMatchObject({roleId:'Imp',stage:'choose',canAnswer:true});
  await adapter.dispatch({type:'submitAction',actionId:'d1',ids:['4']});
  expect(transport.request).toHaveBeenCalledWith({type:'decision.answer',payload:{roomId:room.id,decisionId:'d1',answer:[4]}});
});

it('previews three bluffs locally, then sends role ids only when resolved', async()=>{
  const adapter=start();transport.receive(live([{type:'bluffs',roles:['chef','empath','fortune-teller'],pairs:[],candidates:[],actorSeat:5,roleId:'imp',min:3,max:3}]));
  expect(action(adapter)).toMatchObject({roleId:'__bluffs',stage:'choose',roleCount:3});
  adapter.dispatch({type:'submitAction',roleIds:['Chef','Empath','Fortuneteller'],ids:[]});
  expect(action(adapter).stage).toBe('decision');expect(transport.request).not.toHaveBeenCalled();
  await adapter.dispatch({type:'resolve'});expect(transport.request).toHaveBeenCalledWith({type:'decision.answer',payload:{roomId:room.id,decisionId:'d1',answer:['chef','empath','fortune-teller']}});
  transport.status('disconnected');expect(()=>adapter.dispatch({type:'resolve'})).toThrow();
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

it('projects all room members to every viewer and lets the storyteller seat one before the game starts', async()=>{
  const adapter=start();const snapshot=live();snapshot.game=null;snapshot.room.status='lobby';
  snapshot.room.members=snapshot.room.members.map(member=>member.accountId==='p2'
    ?{...member,seat:null,avatar:'/api/avatars/p2/0123456789abcdef.png'}
    :member.accountId==='p3'?{...member,avatar:'/api/avatars/p3/fedcba9876543210.webp'}:member);
  snapshot.room.members.push({accountId:'late',displayName:'迟到玩家',seat:null,joinedAt:1});
  transport.receive(snapshot);
  expect(adapter.getSnapshot().roomMembers).toEqual([
    {id:'host',name:'说书人',seat:null,host:true,storyteller:true,self:true},
    {id:'p1',name:'玩家1',seat:1,host:false,storyteller:false,self:false},
    {id:'p2',name:'玩家2',avatar:'/api/avatars/p2/0123456789abcdef.png',seat:null,host:false,storyteller:false,self:false},
    {id:'p3',name:'玩家3',avatar:'/api/avatars/p3/fedcba9876543210.webp',seat:3,host:false,storyteller:false,self:false},
    {id:'p4',name:'玩家4',seat:4,host:false,storyteller:false,self:false},
    {id:'p5',name:'玩家5',seat:5,host:false,storyteller:false,self:false},
    {id:'late',name:'迟到玩家',seat:null,host:false,storyteller:false,self:false},
  ]);
  expect(adapter.getSnapshot().seats.find(seat=>seat.number===3)?.avatar).toBe('/api/avatars/p3/fedcba9876543210.webp');
  await adapter.dispatch({type:'assignSeat',id:'late',value:2});
  expect(transport.request).toHaveBeenLastCalledWith({type:'room.assignSeat',payload:{roomId:room.id,targetId:'late',seat:2}});
  const player=start(true);transport.receive(snapshot);
  expect(player.getSnapshot().roomMembers?.find(member=>member.self)).toMatchObject({id:'p1',seat:1});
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

it('lets a member leave the lobby but blocks hosts, storytellers and active games', async()=>{
  const player=start(true); const lobby=live([],true); lobby.game=null; lobby.room.status='lobby'; transport.receive(lobby);
  await player.dispatch({type:'leave'});
  expect(transport.request).toHaveBeenLastCalledWith({type:'room.leave',payload:{roomId:room.id}});
  const host=start(); transport.receive(lobby);
  expect(()=>host.dispatch({type:'leave'})).toThrow('请先转让房主与说书人身份再离开房间');
  transport.receive({...lobby,room:{...lobby.room,hostId:'someone',storytellerId:'host'}});
  expect(()=>host.dispatch({type:'leave'})).toThrow('请先转让说书人身份再离开房间');
  const member=start(true); transport.receive(live([],true));
  expect(()=>member.dispatch({type:'leave'})).toThrow('对局进行中不能离开房间');
});

it('keeps edits and random presets local across snapshots, then submits the whole draft exactly once', async () => {
 const adapter=start(); const initial=live(); initial.game=null; transport.receive(initial);
 await adapter.dispatch({type:'preset',id:'1',text:'Washerwoman'});
 transport.receive(structuredClone(initial));
 expect((adapter.getSnapshot() as import('../src/features/game/model').StorytellerSnapshot).secretSeats[0]?.presetRole).toBe('Washerwoman');
 await adapter.dispatch({type:'preset',id:'1',text:''});
 expect((adapter.getSnapshot() as import('../src/features/game/model').StorytellerSnapshot).secretSeats[0]?.presetRole).toBeUndefined();
 await adapter.dispatch({type:'script',id:'tb'});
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
 const presets=(adapter.getSnapshot() as import('../src/features/game/model').StorytellerSnapshot).secretSeats.map(seat=>seat.presetRole);
 expect(presets.filter(Boolean)).toHaveLength(5);
 await adapter.dispatch({type,value:6});
 const updated=structuredClone(initial); updated.room.seatCount=updated.setup.seatCount=6; updated.room.version++;
 transport.receive(updated);
 const snapshot=adapter.getSnapshot() as import('../src/features/game/model').StorytellerSnapshot;
 expect(snapshot.seats).toHaveLength(6);
 expect(snapshot.secretSeats.slice(0,5).map(seat=>seat.presetRole)).toEqual(presets);
 expect(snapshot.secretSeats[5]?.presetRole).toBeUndefined();
 expect(()=>adapter.dispatch({type:'distribute'})).toThrow('检查');
 expect(transport.request.mock.calls.map(([request])=>request.type)).toEqual([type==='addSeat'?'room.addSeat':'room.setSeatCount']);
});

it('edits a Drunk perception locally and sends it only with the final draft', async () => {
 const adapter=start();const initial=structuredClone(networkSnapshot());
 initial.roles.push({id:'baron',name:'男爵',icon:'Baron',team:'minion',enabled:true});
 initial.setup={...initial.setup,script:{...initial.setup.script!,roles:[...initial.setup.script!.roles,'baron']}};
 transport.receive(initial);
 for(const [i,role] of ['Baron','Drunk','Butler','Washerwoman','Empath','Fortuneteller','Imp'].entries()) adapter.dispatch({type:'preset',id:String(i+1),text:role});
 expect(adapter.getSnapshot().checklist.every(item=>item.done)).toBe(false);
 adapter.dispatch({type:'roleChoice',id:'2',key:'disguise',text:'Librarian'});
 expect(adapter.getSnapshot().checklist.every(item=>item.done)).toBe(true);
 expect((adapter.getSnapshot() as import('../src/features/game/model').StorytellerSnapshot).secretSeats[1]).toMatchObject({presetRole:'Drunk',presetPerceivedRole:'Librarian'});
 expect(transport.request).not.toHaveBeenCalled();
 await adapter.dispatch({type:'distribute'});
 expect(transport.request).toHaveBeenCalledTimes(1);
 expect(transport.request.mock.calls[0]![0].payload.configuration.rolePresets[1]).toEqual({seat:2,role:'drunk',choices:{disguise:'librarian'}});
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
 const before=adapter.getSnapshot() as import('../src/features/game/model').StorytellerSnapshot;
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
 const result=current.getSnapshot() as import('../src/features/game/model').StorytellerSnapshot;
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
 expect((adapter.getSnapshot() as import('../src/features/game/model').StorytellerSnapshot).secretSeats).toEqual((before as import('../src/features/game/model').StorytellerSnapshot).secretSeats);
 expect(transport.request).toHaveBeenCalledTimes(1);
});

it('restores the local draft after re-entering the room and clears it once roles are dealt', () => {
 const initial=live();initial.game=null;
 const adapter=start();transport.receive(initial);
 adapter.dispatch({type:'randomize'});adapter.dispatch({type:'time',key:'chat',value:180});
 const before=adapter.getSnapshot();adapter.dispose?.();
 const resumed=start();transport.receive(structuredClone(initial));
 expect(resumed.getSnapshot().times.chat).toBe(180);
 expect((resumed.getSnapshot() as import('../src/features/game/model').StorytellerSnapshot).secretSeats).toEqual((before as import('../src/features/game/model').StorytellerSnapshot).secretSeats);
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
const entry = (seq: number): LogDto => ({ seq, day: 1, phase: 'day', type: 'dawn', data: {} });
const logIds = (adapter: ReturnType<typeof start>) => adapter.getSnapshot().logs.map(log => log.id);

it('pulls log pages single-flight, merges by seq and re-fetches once sealed without duplicates', async () => {
  const adapter = start();
  const pending: Array<(value: unknown) => void> = [];
  const offsets: number[] = [];
  transport.request.mockImplementation((request: { type: string; payload?: { afterOffset?: number } }) => {
    if (request.type !== 'session.log') return Promise.resolve({ accepted: true });
    offsets.push(request.payload!.afterOffset!);
    return new Promise(resolve => pending.push(resolve));
  });
  const state = live(); state.game!.logHead = 3; transport.receive(state);
  expect(offsets).toEqual([0]);
  transport.receive(structuredClone(state));
  expect(offsets).toEqual([0]);
  pending.shift()!({ entries: [entry(3), entry(1)], head: 3, hasMore: true });
  await vi.waitFor(() => expect(offsets).toEqual([0, 2]));
  pending.shift()!({ entries: [entry(2)], head: 3, hasMore: false });
  await vi.waitFor(() => expect(logIds(adapter)).toEqual(['game:1', 'game:2', 'game:3']));
  const sealed = structuredClone(state); sealed.game!.lifecycle = 'ended'; sealed.game!.logHead = 4;
  transport.receive(sealed);
  await vi.waitFor(() => expect(offsets).toEqual([0, 2, 0]));
  pending.shift()!({ entries: [entry(1), entry(2), entry(3), entry(4)], head: 4, hasMore: false });
  await vi.waitFor(() => expect(logIds(adapter)).toEqual(['game:1', 'game:2', 'game:3', 'game:4']));
});

it('stops at the last successful page after a failure and retries without a head change', async () => {
  const adapter = start();
  const offsets: number[] = []; let fail = true;
  transport.request.mockImplementation((request: { type: string; payload?: { afterOffset?: number } }) => {
    if (request.type !== 'session.log') return Promise.resolve({ accepted: true });
    const afterOffset = request.payload!.afterOffset!; offsets.push(afterOffset);
    if (fail && afterOffset === 1) { fail = false; return Promise.reject(new Error('日志同步失败')); }
    return Promise.resolve(afterOffset === 0
      ? { entries: [entry(1)], head: 2, hasMore: true }
      : { entries: [entry(2)], head: 2, hasMore: false });
  });
  const state = live(); state.game!.logHead = 2; transport.receive(state);
  await vi.waitFor(() => expect(adapter.getSnapshot().network.error).toBe('日志同步失败'));
  expect(logIds(adapter)).toEqual(['game:1']);
  transport.receive(structuredClone(state));
  await vi.waitFor(() => expect(logIds(adapter)).toEqual(['game:1', 'game:2']));
  expect(offsets).toEqual([0, 1, 1]);
  expect(adapter.getSnapshot().network.error).toBeUndefined();
});

it('retries a failed log page on its own instead of waiting for the next snapshot', async () => {
  const adapter = start();
  const offsets: number[] = []; let fail = true;
  transport.request.mockImplementation((request: { type: string; payload?: { afterOffset?: number } }) => {
    if (request.type !== 'session.log') return Promise.resolve({ accepted: true });
    const afterOffset = request.payload!.afterOffset!; offsets.push(afterOffset);
    if (fail && afterOffset === 1) { fail = false; return Promise.reject(new Error('日志同步失败')); }
    return Promise.resolve(afterOffset === 0
      ? { entries: [entry(1)], head: 2, hasMore: true }
      : { entries: [entry(2)], head: 2, hasMore: false });
  });
  const state = live(); state.game!.logHead = 2; transport.receive(state);
  await vi.waitFor(() => expect(adapter.getSnapshot().network.error).toBe('日志同步失败'));
  await vi.waitFor(() => expect(logIds(adapter)).toEqual(['game:1', 'game:2']), { timeout: 2000 });
  expect(offsets).toEqual([0, 1, 1]);
  expect(adapter.getSnapshot().network.error).toBeUndefined();
});

it('keeps cached entries but rewinds to zero when a head falls behind the offset', async () => {
  const adapter = start(); let head = 2; const offsets: number[] = [];
  transport.request.mockImplementation((request: { type: string; payload?: { afterOffset?: number } }) => {
    if (request.type !== 'session.log') return Promise.resolve({ accepted: true });
    const afterOffset = request.payload!.afterOffset!; offsets.push(afterOffset);
    return Promise.resolve({ entries: Array.from({ length: Math.max(0, head - afterOffset) }, (_, index) => entry(afterOffset + index + 1)), head, hasMore: false });
  });
  const state = live(); state.game!.logHead = head; transport.receive(state);
  await vi.waitFor(() => expect(logIds(adapter)).toEqual(['game:1', 'game:2']));
  head = 1;
  const behind = live(); behind.game!.logHead = head; transport.receive(behind);
  await vi.waitFor(() => expect(offsets).toEqual([0, 0]));
  expect(logIds(adapter)).toEqual(['game:1', 'game:2']);
});

it('surfaces log failures only while connected', async () => {
  const adapter = start();
  transport.request.mockImplementation((request: { type: string }) => request.type === 'session.log'
    ? Promise.reject(new Error('日志同步失败'))
    : Promise.resolve({ accepted: true }));
  const state = live(); state.game!.logHead = 1;
  transport.status('disconnected');
  transport.receive(state);
  expect(adapter.getSnapshot().network.error).toBeUndefined();
  transport.status('connected');
  await vi.waitFor(() => expect(adapter.getSnapshot().network.error).toBe('日志同步失败'));
  transport.status('disconnected');
  expect(adapter.getSnapshot().network.error).toBeUndefined();
});

it('disposes the active adapter and notifies its owner when membership is removed',()=>{const removed=vi.fn();const adapter=createRemoteAdapter(room,removed);adapter.subscribe(()=>{});transport.removed('kicked');expect(transport.dispose).toHaveBeenCalledOnce();expect(removed).toHaveBeenCalledWith('kicked');});
it('preserves falsy private receipt values without disclosing other roles',async()=>{const adapter=start(true);const state=live([],true);serveLogs([{seq:1,day:0,phase:'night',type:'learn',data:{type:'evilNeighborCount',count:0}},{seq:2,day:0,phase:'night',type:'learn',data:{type:'demonAmongTwo',yes:false,players:[{seat:2,alive:true},{seat:3,alive:true}]}}]);state.game!.logHead=2;transport.receive(state);await vi.waitFor(()=>expect(adapter.getSnapshot().nightInformation?.map(info=>info.value)).toEqual([0,false]));expect(adapter.getSnapshot()).not.toHaveProperty('secretSeats');});

it('renders authoritative tied and invalidated vote outcomes and public Slayer results', async () => {
  const adapter = start(true); const data = live([], true);
  const entries: LogDto[] = [
    { seq: 1, day: 1, phase: 'day', type: 'voteResult', data: { nominee: 2, votes: 3, tied: true, invalidated: false, result: 'rejected' } },
    { seq: 2, day: 1, phase: 'day', type: 'voteResult', data: { nominee: 3, votes: 0, tied: false, invalidated: true, result: 'rejected' } },
    { seq: 3, day: 1, phase: 'day', type: 'declarationResult', data: { actor: 1, ability: 'slayer', target: 2, intentId: 'ceremony', text: '没有发生任何事' } },
  ];
  serveLogs(entries); data.game!.logHead = entries.length; transport.receive(data);
  await vi.waitFor(() => expect(adapter.getSnapshot().logs).toHaveLength(3));
  expect(adapter.getSnapshot().logs[0]!.text).toContain('平票');
  expect(adapter.getSnapshot().logs[1]!.text).toContain('无效');
  expect(adapter.getSnapshot().logs[2]).toMatchObject({ text: '没有发生任何事', public: true });
  adapter.dispose?.();
});

it('renders the Saint server verdict as a Chinese result without predicting it before settlement', () => {
  const adapter = start(true); const data = live([], true);
  transport.receive(data); expect(adapter.getSnapshot().winnerReason).toBeUndefined();
  data.game!.lifecycle = 'ended'; data.game!.verdict = { winner: 'evil', reason: 'saint-executed' };
  transport.receive(data); expect(adapter.getSnapshot().winnerReason).toBe('圣徒因处决死亡，其阵营落败'); adapter.dispose?.();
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
 const events=['authorized','opened','collapsed','ended'];
 serveLogs(events.map((event,i)=>({seq:i+1,day:0,phase:'night' as const,type:'grimoireDisplay',recipientSeat:1,sourceSeat:1,sourceRoleId:'spy',data:{event}})));
 data.game!.logHead=4;transport.receive(data);
 await vi.waitFor(()=>expect(adapter.getSnapshot().logs).toHaveLength(4));
 expect(adapter.getSnapshot().logs.map(log=>log.text)).toEqual(['魔典展示已获批准，等待主动查看。','已打开魔典。','已收起魔典，可在授权期间再次查看。','本次魔典展示已结束。']);
 expect(adapter.getSnapshot().logs.every(log=>!log.public && log.type==='裁定')).toBe(true);
 if(player) expect(adapter.getSnapshot().ownLogs).toHaveLength(4);
 adapter.dispose?.();
});
