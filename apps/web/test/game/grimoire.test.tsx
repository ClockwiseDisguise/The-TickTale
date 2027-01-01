// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { cleanupGameRoom, mockGameRoomBrowser } from '../fixtures/gameRoom';
import { snapshotSchema, type SnapshotDto } from '@ticktale/protocol';
import { journalGroups } from '../../src/features/game/journal/journalGroups';
import { GameRoom } from '../../src/features/game/GameRoom';
import { GrimoirePreparation, GrimoireControls, grimoireTable } from '../../src/features/game/panels/GrimoirePanel';
import { SeatRing } from '../../src/features/game/seats/SeatRing';
import { type BeginSelection } from '../../src/features/game/selection/types';
import { networkSnapshot, room, hostSnapshot, playerSnapshot, targetAction } from '../fixtures/snapshots';
const transport=vi.hoisted(()=>({receive:(_snapshot:SnapshotDto)=>{},status:(_status:'connected'|'disconnected')=>{},request:vi.fn()}));
vi.mock('../../src/shared/network',()=>({Connection:class {constructor(_room:string,receive:typeof transport.receive,status:typeof transport.status){transport.receive=receive;transport.status=status;} request=transport.request;dispose=vi.fn();}}));
beforeEach(() => {
  sessionStorage.clear();
  mockGameRoomBrowser();
  transport.request.mockResolvedValue({ accepted: true });
});
afterEach(cleanupGameRoom);
it.each(['drunk','test-mask'])('renders authorized perception and consumed vote independently of role %s, then clears both',role=>{
 const snapshot=playerSnapshot({grimoire:{state:'viewing',id:'grant-one',actorSeat:1,players:[{seat:2,role,perceivedRole:'washerwoman',alignment:'good',alive:false,drunk:true,poisoned:false,deadVoteAvailable:false}]}});
 const table=grimoireTable(snapshot);
 expect(table.seats[1]).toMatchObject({deadVoteUsed:true,perceivedReveal:'Washerwoman'});
 expect(snapshot.seats[1]).toMatchObject({alive:true,deadVoteUsed:false});
 const props={selection:null,onChoose(){},onSeat(){},onManage(){},now:0};
 const {rerender}=render(<SeatRing {...props} snapshot={table}/>);
 expect(screen.getByLabelText('2号认知角色：洗衣妇')).toBeTruthy();
 expect(screen.queryByRole('button',{name:/设置2号认知角色/})).toBeNull();
 rerender(<SeatRing {...props} snapshot={grimoireTable({...snapshot,grimoire:undefined})}/>);
 expect(screen.queryByLabelText('2号认知角色：洗衣妇')).toBeNull();
});
function projection(state:'awaiting'|'ready'|'viewing'|undefined):SnapshotDto{
 const {configuration:_,...base}=networkSnapshot();
 return snapshotSchema.parse({...base,room:{...base.room,status:'playing'},roles:[...base.roles,{id:'spy',name:'间谍',icon:'Spy',team:'minion',enabled:true}],game:{id:'spy-game',lifecycle:'running',busy:true,phase:'night',dayNumber:0,players:Array.from({length:7},(_,i)=>({seat:i+1,alive:true})),self:{seat:1,role:'spy',alignment:'evil'},actions:[],decisions:[],journalHead:0,journalEpoch:'game:seat1',voting:null,nominations:[],pendingExecution:null,executionResolved:false,verdict:null,...(state?{grimoire:{state,actorSeat:1,...(state==='awaiting'?{}:{id:'grant-one',deadline:10000}),...(state==='viewing'?{players:Array.from({length:7},(_,i)=>({seat:i+1,role:i===6?'imp':'washerwoman',alignment:i===6?'evil':'good',alive:i!==6,drunk:false,poisoned:i===6,perceivedRole:null,deadVoteAvailable:i!==6}))}:{})}}:{})}});
}
it('keeps a mismatched grant closed and excludes hidden identities and status from both tabs', async () => {
  render(<GameRoom room={{ ...room, viewer: 'player', profile: { ...room.profile, id: 'p1' } }} onLeave={() => {}} onProfile={() => {}} />);
  const wrong = projection('viewing');
  wrong.game!.grimoire!.actorSeat = 2;
  await act(async () => { transport.status('connected'); transport.receive(wrong); });
  expect(screen.queryByRole('dialog', { name: '魔典' })).toBeNull();
  expect(screen.queryByLabelText('中毒')).toBeNull();

  const masked = projection('viewing');
  const grant = masked.game!.grimoire!;
  const row = grant.players![6]!;
  Object.assign(row, { role: null, alignment: null, perceivedRole: 'imp', alive: true });
  grant.players![1]!.role = 'monk';
  grant.timeline = [{ id: 'g1', day: 0, phase: 'night', category: 'state', seq: 1, actorSeat: 2,
    audience: { kind: 'truth' }, event: { type: 'privateState.changed', key: 'protection',
      role: 'monk', state: 'active', ownerSeat: 2, targetSeat: 3 } }];
  await act(async () => transport.receive(masked));
  const viewer = within(screen.getByRole('dialog', { name: '魔典' }));
  expect(viewer.queryByLabelText('中毒')).toBeNull();
  expect(viewer.queryByLabelText(/小恶魔/)).toBeNull();
  fireEvent.click(viewer.getByRole('button', { name: '列表' }));
  fireEvent.click(viewer.getByRole('button', { name: /7号，玩家7，身份已遮挡/ }));
  fireEvent.click(viewer.getByRole('button', { name: '相关日志' }));
  expect(viewer.getByText('暂无相关日志')).toBeTruthy();
  fireEvent.click(viewer.getByRole('button', { name: /全部日志/ }));
  expect(viewer.getByRole('tabpanel').textContent).toContain('2号 玩家2（僧侣）守护了3号 玩家3（洗衣妇）。');
  expect(viewer.getByRole('tabpanel').textContent).not.toMatch(/中毒|小恶魔/);
  await act(async () => transport.receive(projection(undefined)));
  expect(screen.queryByRole('dialog', { name: '魔典' })).toBeNull();
});

it('直接复用原日志整句和昼夜分组，相关日志按合并后的行动筛选', async () => {
  render(<GameRoom room={{ ...room, viewer: 'player', profile: { ...room.profile, id: 'p1' } }} onLeave={() => {}} onProfile={() => {}} />);
  const snap = projection('viewing');
  const book = snap.game!.grimoire!;
  const players = book.players!;
  players[0]!.role = 'spy';
  players[1]!.role = 'poisoner';
  const raw = { day: 0, phase: 'night' as const, audience: { kind: 'truth' as const }, actorSeat: 2, actionId: 'g1' };
  const ability = { role: 'poisoner', abilityKey: 'poison' };
  book.timeline = [
    { ...raw, id: 'g1', seq: 1, category: 'ability', event: { type: 'action.started', ...ability, mode: 'actual' } },
    { ...raw, id: 'g2', seq: 2, category: 'ability', audience: { kind: 'seat', seat: 2 },
      event: { type: 'choice.made', chooserSeat: 2, choiceKind: 'player', displayRole: 'poisoner', selection: { seats: [3] } } },
    { ...raw, id: 'g3', seq: 3, category: 'state', event: { type: 'effect.changed', effectId: 'p1',
      kind: 'poisoned', role: 'poisoner', sourceSeat: 2, targetSeat: 3, state: 'active' } },
    { ...raw, id: 'g4', seq: 4, category: 'ability', event: { type: 'action.resolved', ...ability, outcome: 'effective', targetSeat: 3 } },
    { id: 'g5', seq: 5, category: 'publicAction', audience: { kind: 'public' }, day: 1, phase: 'day',
      event: { type: 'nomination.made', nominator: 5, nominee: 6 } },
  ];
  const seats = players.map(p => ({ number: p.seat, name: snap.room.members.find(m => m.seat === p.seat)?.displayName ?? '玩家' + p.seat,
    revealedRole: p.role!, revealedFaction: p.alignment! }));
  const original = journalGroups(book.timeline, seats, { storyteller: true });
  expect(original[0]!.rows).toHaveLength(1);
  const line = original[0]!.rows[0]!.text;
  expect(line).toMatch(/2号.*3号/);
  await act(async () => { transport.status('connected'); transport.receive(snap); });
  const viewer = within(screen.getByRole('dialog', { name: '魔典' }));
  fireEvent.click(viewer.getByRole('button', { name: /^3号，/ }));
  fireEvent.click(viewer.getByRole('button', { name: '相关日志' }));
  const panel = () => viewer.getByRole('tabpanel');
  expect(panel().textContent).toContain(line);
  expect(panel().textContent).not.toContain('提名');
  fireEvent.click(viewer.getByRole('button', { name: /全部日志/ }));
  expect(Array.from(panel().querySelectorAll('summary'), node => node.textContent)).toEqual(original.map(g => g.title).reverse());
  expect(panel().textContent).toContain(original[1]!.rows[0]!.text);
  expect(panel().textContent).toContain(line);
  expect(panel().querySelectorAll('details')[0]!.open).toBe(true);
  fireEvent.click(panel().querySelector('summary')!);
  expect(panel().querySelectorAll('details')[0]!.open).toBe(false);
});

it('opens an isolated grimoire only after authorization and clears secrets on cover, revoke and disconnect',async()=>{
 render(<GameRoom room={{...room,viewer:'player',profile:{...room.profile,id:'p1'}}} onLeave={()=>{}} onProfile={()=>{}}/>);
 await act(async()=>{transport.status('connected');transport.receive(projection('awaiting'));});
 expect(screen.queryByRole('button',{name:'查看魔典'})).toBeNull();
 await act(async()=>transport.receive(projection('ready')));
 fireEvent.click(screen.getByRole('button',{name:'查看魔典'}));
 await vi.waitFor(()=>expect(transport.request).toHaveBeenCalledWith({type:'grimoire.open',payload:{roomId:room.id,grantId:'grant-one'}}));
 expect(screen.queryByRole('button',{name:/7号，玩家7，小恶魔/})).toBeNull();
 await act(async()=>transport.receive(projection('viewing')));
 const viewer=within(screen.getByRole('dialog',{name:'魔典'}));
 expect(viewer.getByRole('button',{name:/7号，玩家7，小恶魔，死亡/})).toBeTruthy();
 const left=screen.getByLabelText('对局静态展示'); expect(within(left).queryByLabelText('中毒')).toBeNull();
 expect(viewer.getByLabelText('中毒')).toBeTruthy();
 fireEvent.click(viewer.getByRole('button',{name:/7号，玩家7，小恶魔/}));
 fireEvent.click(viewer.getByRole('button',{name:'相关日志'}));
 expect(viewer.getByRole('tabpanel').textContent).toContain('7号 玩家7中毒。');
 expect(viewer.getByRole('tabpanel').textContent).toContain('已用死亡票');
 expect(screen.queryByText('说书人裁定死亡')).toBeNull();
 fireEvent.click(viewer.getByRole('button',{name:'遮屏'}));
 expect(viewer.queryByRole('tabpanel')).toBeNull();
 await vi.waitFor(()=>expect(transport.request).toHaveBeenCalledWith({type:'grimoire.close',payload:{roomId:room.id,grantId:'grant-one'}}));
 await act(async()=>transport.receive(projection('ready')));
 expect(screen.queryByRole('button',{name:/7号，玩家7，小恶魔/})).toBeNull();
 await act(async()=>transport.receive(projection('viewing')));
 await act(async()=>transport.status('disconnected'));
 expect(screen.queryByRole('dialog',{name:'魔典'})).toBeNull();
 await act(async()=>transport.status('connected'));
 expect(screen.queryByRole('button',{name:/7号，玩家7，小恶魔/})).toBeNull();
 await act(async()=>transport.receive(projection('viewing')));
 fireEvent.click(within(screen.getByRole('dialog',{name:'魔典'})).getByRole('button',{name:'查看完毕'}));
 await vi.waitFor(()=>expect(transport.request).toHaveBeenCalledWith({type:'grimoire.finish',payload:{roomId:room.id,grantId:'grant-one'}}));
 await act(async()=>transport.receive(projection(undefined)));
 expect(screen.queryByRole('button',{name:'查看完毕'})).toBeNull();
 expect(screen.queryByRole('button',{name:/7号，玩家7，小恶魔/})).toBeNull();
 expect(localStorage.length).toBe(0);
});
it('edits prepared seats with typed controls and preserves the decision draft through revisions',()=>{
 const snapshot=hostSnapshot(); const send=vi.fn();
 const decision:import('@ticktale/protocol').DecisionDto={id:'prepare-spy',kind:'storyteller',type:'grimoire',prompt:'向 4 号展示魔典',actorSeat:4,roleId:'spy',canAnswer:true,candidates:[],min:1,max:1,roles:[],pairs:[],allowNone:false,
  grimoire:{type:'grimoire',editable:true,roles:['washerwoman','imp','drunk'],perceivedRoles:['washerwoman','librarian'],perceptionRoles:{drunk:['washerwoman','librarian']},players:[{seat:1,role:'imp',alignment:'evil',alive:false,drunk:true,poisoned:true,perceivedRole:null,deadVoteAvailable:true}]}};
 const preview = {decisionId: decision.id, open: vi.fn(), players: decision.grimoire!.players.map(p => ({...p,role:'washerwoman'}))};
 const active = hostSnapshot({queue:[{...targetAction('Spy'),id:'grimoire-card', decision}]});
 const originalSeat = {...active.seats[0]};
 const table = grimoireTable(active, preview);
 expect(table.seats[0]?.revealedRole).toBe('Washerwoman');
 expect(active.seats[0]).toEqual(originalSeat);
 expect(grimoireTable(active, {...preview,decisionId:'expired'})).toBe(active);
 expect(grimoireTable(playerSnapshot(),preview).grimoire).toBeUndefined();
 let request: Parameters<BeginSelection>[0] | undefined;
 const begin: BeginSelection = value => { request = value; };
 const {rerender}=render(<GrimoirePreparation decision={decision} snapshot={snapshot} send={send} begin={begin}/>);
 expect(screen.queryByRole('button',{name:'1号角色'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'编辑1号'}));
 fireEvent.click(screen.getByRole('button',{name:'1号角色'}));
 expect(request).toMatchObject({kind:'roles',count:1,eligible:['Washerwoman','Imp','Drunk']});
 act(()=>request!.complete(['Washerwoman']));
 fireEvent.click(screen.getByRole('button',{name:'善良'}));
 fireEvent.click(screen.getByLabelText('1号存活'));fireEvent.click(screen.getByLabelText('1号醉酒'));fireEvent.click(screen.getByLabelText('1号中毒'));
 rerender(<GrimoirePreparation decision={{...decision}} snapshot={{...snapshot}} send={send} begin={begin}/>);
 expect(screen.getByRole('button',{name:'1号角色'}).textContent).toContain('洗衣妇');
 expect(document.querySelector('textarea')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'1号角色'}));act(()=>request!.complete(['Drunk']));
 fireEvent.click(screen.getByRole('button',{name:'1号认知角色'}));
 expect(request?.eligible).toEqual(['Washerwoman','Librarian']);
 act(()=>request!.complete(['Librarian']));
 expect(send).not.toHaveBeenCalled();
 rerender(<GrimoirePreparation decision={{ ...decision, grimoire: { ...decision.grimoire!, perceivedRoles: ['washerwoman'], perceptionRoles:{drunk:['washerwoman']} } }} snapshot={snapshot} send={send} begin={begin}/>);
 expect(screen.getByRole('button',{name:'1号认知角色'}).textContent).not.toContain('图书管理员');
 expect(send).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'1号认知角色'}));
 expect(request?.eligible).toEqual(['Washerwoman']);
 act(()=>request!.complete(['Washerwoman']));
 expect(screen.getByRole('button',{name:'1号认知角色'}).textContent).toContain('洗衣妇');
 fireEvent.click(screen.getByLabelText('1号死亡票可用'));
 fireEvent.click(screen.getByRole('button',{name:'完成'}));
 fireEvent.click(screen.getByRole('button',{name:'确认行动'}));
 expect(send).toHaveBeenCalledWith({type:'answer',actionId:'prepare-spy',answer:{confirmed:true,players:[{seat:1,role:'drunk',alignment:'good',alive:true,drunk:false,poisoned:false,perceivedRole:'washerwoman',deadVoteAvailable:false}]}});
});
it('shows the authoritative mask without offering edits to undisclosed token fields', () => {
 const decision: import('@ticktale/protocol').DecisionDto = {
   id: 'masked-widow', kind: 'storyteller', type: 'grimoire', prompt: '展示魔典', actorSeat: 4, roleId: 'widow', canAnswer: true,
   candidates: [], min: 1, max: 1, roles: [], pairs: [], allowNone: false, reference: { hiddenTokenSeats: [1] },
   grimoire: { type: 'grimoire', editable: true, roles: ['imp', 'washerwoman'], perceivedRoles: [],
     players: ['imp', 'washerwoman'].map((role, index) => ({ seat: index + 1, role, alignment: index ? 'good' : 'evil',
       alive: true, drunk: false, poisoned: false, perceivedRole: null, deadVoteAvailable: true })) },
 };
 const send = vi.fn();
 render(<GrimoirePreparation decision={decision} snapshot={hostSnapshot()} send={send} begin={() => {}} />);
 expect(screen.getByText(/玩家看不到1号的角色/)).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'编辑2号'}));
 expect(screen.getByRole('button', { name: '2号角色' })).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'完成'}));
 fireEvent.click(screen.getByRole('button',{name:'编辑1号'}));
 expect(screen.queryByLabelText('1号阵营')).toBeNull();
 expect(screen.queryByRole('button', { name: '1号角色' })).toBeNull();
 fireEvent.click(screen.getByLabelText('1号中毒'));
 fireEvent.click(screen.getByRole('button',{name:'完成'}));
 fireEvent.click(screen.getByRole('button', { name: '确认行动' }));
 expect(send.mock.calls[0]?.[0].answer.players[0]).toMatchObject({ seat: 1, poisoned: true });
});

it('retains storyteller finish and continue-wait controls after automated approval',()=>{
 const send=vi.fn();render(<GrimoireControls snapshot={hostSnapshot({grimoire:{state:'ready',id:'grant-one',actorSeat:4,deadline:10}})} send={send} now={20}/>);
 expect(screen.getByText('等待已超时，请继续等待或结束展示。')).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'继续等待'}));
 fireEvent.click(screen.getByRole('button',{name:'结束展示'}));
 expect(send.mock.calls.map(call=>call[0].type)).toEqual(['grimoireWait','grimoireFinish']);
});

it('shows ended Spy display after reconnect without restoring secret rows, then resets for the next action',async()=>{
 render(<GameRoom room={{...room,viewer:'player',profile:{...room.profile,id:'p1'}}} onLeave={()=>{}} onProfile={()=>{}}/>);
 const ended=projection(undefined); ended.game!.grimoireCompleted=true;
 await act(async()=>{transport.status('connected');transport.receive(ended);});
 expect(screen.getByText('本夜魔典展示已结束，等待黎明。')).toBeTruthy();
 expect(screen.queryByRole('button',{name:'查看魔典'})).toBeNull();
 await act(async()=>{transport.status('disconnected');transport.status('connected');transport.receive(ended);});
 expect(screen.getByText('本夜魔典展示已结束，等待黎明。')).toBeTruthy();
 expect(screen.queryByRole('button',{name:/7号，玩家7，小恶魔/})).toBeNull();
 await act(async()=>transport.receive(projection('awaiting')));
 expect(screen.queryByText('本夜魔典展示已结束，等待黎明。')).toBeNull();
 expect(screen.queryByRole('button',{name:'查看魔典'})).toBeNull();
});

it('edits perception declared by an arbitrary role using its own two candidates',()=>{
 const snapshot=hostSnapshot();let request:Parameters<BeginSelection>[0]|undefined;
 const decision:import('@ticktale/protocol').DecisionDto={id:'arbitrary-display',kind:'storyteller',type:'grimoire',prompt:'展示',actorSeat:4,roleId:'test-reader',canAnswer:true,candidates:[],min:1,max:1,roles:[],pairs:[],allowNone:false,
 grimoire:{type:'grimoire',editable:true,roles:['test-mask'],perceivedRoles:['washerwoman','librarian'],perceptionRoles:{'test-mask':['washerwoman','librarian']},players:[{seat:1,role:'test-mask',alignment:'good',alive:true,drunk:false,poisoned:false,perceivedRole:'washerwoman',deadVoteAvailable:true}]}};
 render(<GrimoirePreparation decision={decision} snapshot={snapshot} send={vi.fn()} begin={value=>{request=value;}}/>);
 fireEvent.click(screen.getByRole('button',{name:'编辑1号'}));
 fireEvent.click(screen.getByRole('button',{name:'1号认知角色'}));
 expect(request?.eligible).toEqual(['Washerwoman','Librarian']);
 act(()=>request!.complete(['Librarian']));
 expect(screen.getByRole('button',{name:'1号认知角色'}).textContent).toContain('图书管理员');
});
