import { expect, it } from 'vitest';
import { createOfficialRegistry } from '@ticktale/characters';
import { journalEntriesFor, type AccountId, type GameId, type RoomId } from '@ticktale/core';
import { parseDecisionAnswer } from '@ticktale/llm/player';
import type { SnapshotDto } from '@ticktale/protocol';
import { createGameSession } from '@ticktale/room';
import { createTestRandom } from '../../../../packages/room/test/test-kit.js';
import { actionCommand, defaultAnswer, planPlayerActions } from '../../src/application/ai-player/runtime/room-ai-actions.js';
import { mapGameSnapshot } from '../../src/application/rooms/view-mapper.js';

it.each([
  { role: 'zhen', chosen: [3,5,2], watch: 2 },
  { role: 'banxian', chosen: [3,5,4], watch: 1 },
])('实房首夜含 $role，AI 多选保序、方士密选、引路人不泄露命中依据', async ({role, chosen, watch}) => {
  const roles = ['dianyuzhang','fangshi','yinluren',role,'assassin'];
  const {game,host,player,read,plan,members,answer,start} = fixture(roles);
  await start();
  const night = game.dispatch({ type: 'enterNight' }, host);
  try {
    await expect.poll(() => game.pending[0]?.ownerSeat).toBe(1);
    expect(plan(1).task).toMatchObject({kind:'choosePlayers',min:1,max:3});
    expect(() => answer(1,{kind:'choosePlayers',seats:[]})).toThrow();
    answer(1,{kind:'choosePlayers',seats:chosen});
    await expect.poll(() => game.pending[0]?.ownerSeat).toBe(2);
    expect(plan(2).task).toMatchObject({kind:'ability',allowSkip:false});
    expect(() => answer(2,{kind:'ability',optionId:'0'})).toThrow();
    answer(2,{kind:'ability',optionId:'3'});
    await expect.poll(() => game.pending[0]?.ownerSeat).toBe(3);
    game.syncMembers(members.slice(1));
    game.syncMembers(members);
    const own = journalEntriesFor(game.state.journal,player(1));
    expect(own.map(e => e.event)).toContainEqual(expect.objectContaining({type:'choice.made',selection:{seats:chosen}}));
    if (role === 'banxian') {
      expect(journalEntriesFor(game.state.journal,host).map(e => e.event)).toContainEqual(
        expect.objectContaining({ rule: 'choiceRedirected', targetSeat: 4, redirect: expect.objectContaining({ seat: 1 }) }));
      for (const { seat, accountId } of members)
        expect(JSON.stringify([read(seat).actionCards, game.seatHistory(seat, accountId)])).not.toContain('choiceRedirected');
    }
    expect(plan(3).task).toMatchObject({kind:'choosePlayers',min:1,max:3,candidates:[1,2,4,5]});
    expect(() => answer(3,{kind:'choosePlayers',seats:[]})).toThrow();
    answer(3,{kind:'choosePlayers',seats:[watch]});
    await expect.poll(() => mapGameSnapshot(game.snapshot(host))!.decisions[0]?.type).toBe('informationPlan');
    const decision = mapGameSnapshot(game.snapshot(host))!.decisions[0]!;
    const info = decision.informationPlan!.plan;
    expect(info.options[0]!.message).toEqual({type:'yinlurenHit',yes:true});
    game.answer(game.pending[0]!.id, {planId:info.id,revision:info.revision,optionId:info.options[0]!.id});
    await night;
    const seen = journalEntriesFor(game.state.journal,player(3)).map(e => e.event);
    expect(seen).toContainEqual(expect.objectContaining({type:'information.received',actualMessage:{type:'yinlurenHit',yes:true}}));
    expect(JSON.stringify(seen)).not.toMatch(/ruling\.made|attack\.declared|group-choice\.resolved|choiceRedirected/);
    expect(JSON.stringify(seen)).not.toContain(JSON.stringify(chosen));
  } finally { game.close(); await night.catch(() => {}); }
});

it('鸩与暴君奖励夜允许 AI 保留能力或空选，禁止重复和越界', () => {
  const role = {kind:'chooseRole', candidates:['monk'],allowSkip:true} as const;
  const bonus = {kind:'choosePlayers',min:0,max:2,candidates:[1,2,3]} as const;
  expect(parseDecisionAnswer(defaultAnswer(role),role)).toEqual({kind:'chooseRole',roleId:null});
  expect(parseDecisionAnswer(defaultAnswer(bonus),bonus)).toEqual({kind:'choosePlayers',seats:[]});
  expect(() => parseDecisionAnswer({kind:'choosePlayers',seats:[1,1]},bonus)).toThrow();
  expect(() => parseDecisionAnswer({kind:'choosePlayers',seats:[1,2,3]},bonus)).toThrow();
});

function fixture(roles:string[], pool = roles) {
  const gameId = 'huadeng-room' as GameId;
  const host = { kind: 'storyteller' } as const;
  const player = (seat: number) => ({ kind: 'player' as const, seat });
  const members = roles.map((_, i) => ({ seat: i + 1, accountId: ('p' + (i + 1)) as AccountId }));
  const game = createGameSession({ roomId: '100008' as RoomId, gameId, registry: createOfficialRegistry(), members,
    random: createTestRandom(), confirmRoutineActions: false, manualProgression: true });
  const read = (seat: number) => mapGameSnapshot(game.snapshot(player(seat), members[seat - 1]!.accountId))!;
  const plan = (seat: number) => planPlayerActions({room:{status:'playing'},setup:{},game:read(seat)} as SnapshotDto,false,0)[0]!;
  const answer = (seat: number, raw: unknown) => {
    const p = plan(seat);
    const cmd = actionCommand(p, parseDecisionAnswer(raw, p.task), 'ai');
    if (cmd.type !== 'decision.answer') throw Error('expected answer');
    const pending = game.pending.find(d => d.id === cmd.decisionId);
    if (!pending) throw Error('unknown pending decision');
    game.answer(pending.id, cmd.answer);
  };
  const start = () => game.start({ gameId, script: { roles:pool, minPlayers: 5, maxPlayers: 5 },
    seats: roles.map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
  return {game,host,player,members,read,plan,answer,start};
}

it('蛊雕密选方向，AI 只能提交给出的两个选项，私信不随重连外泄',async () => {
  const {game,host,members,read,plan,answer,start} = fixture(['gudiao','slayer','tixingguan','imp','dagengren']);
  await start();
  const night = game.dispatch({type:'enterNight'},host);
  try {
    await expect.poll(()=>game.pending[0]?.ownerSeat).toBe(1);
    expect(plan(1).task).toMatchObject({kind:'ability',options:[{id:'keep'},{id:'reverse'}],allowSkip:false});
    expect(()=>answer(1,{kind:'ability',optionId:'skip'})).toThrow();
    answer(1,{kind:'ability',optionId:'keep'});
    await night;
    game.syncMembers(members.slice(1)); game.syncMembers(members);
    expect(JSON.stringify(read(1).actionCards)).toContain('gudiaoRole');
    expect(JSON.stringify(read(2).actionCards)).not.toMatch(/gudiaoRole|group-choice|逆时针/);
  } finally {game.close();await night.catch(()=>{});}
});

it('实房次夜打更人猜距、巡察盲选角色、死亡爪牙获奸佞选择且不读他人答案',async () => {
  const roles=['dagengren','xuncha','slayer','jianning','scarlet-woman'];
  const {game,host,members,read,plan,answer,start} = fixture(roles,[...roles,'monk','assassin']);
  await start();
  await game.dispatch({type:'enterNight'},host);
  await game.dispatch({type:'enterDay'},host);
  const night = game.dispatch({type:'enterNight'},host);
  try {
    await expect.poll(()=>game.pending[0]?.ownerSeat).toBe(1);
    expect(plan(1).task).toMatchObject({kind:'ability',options:[{id:'0'},{id:'1'},{id:'2'}]});
    answer(1,{kind:'ability',optionId:'0'});
    await expect.poll(()=>game.pending[0]?.ownerSeat).toBe(2);
    expect(plan(2).task).toMatchObject({kind:'chooseRole',candidates:expect.arrayContaining(['monk','slayer','xuncha'])});
    answer(2,{kind:'chooseRole',roleId:'xuncha'});
    await expect.poll(()=>read(2).decisions[0]?.choiceIndex).toBe(2);
    expect(()=>answer(2,{kind:'chooseRole',roleId:'xuncha'})).toThrow();
    answer(2,{kind:'chooseRole',roleId:'slayer'});
    await expect.poll(()=>game.pending[0]?.ownerSeat).toBe(4);
    answer(4,{kind:'choosePlayers',seats:[5]});
    await expect.poll(()=>game.pending[0]?.ownerSeat).toBe(5);
    game.syncMembers(members.slice(0,4));game.syncMembers(members);
    expect(plan(5).task).toMatchObject({kind:'choosePlayers',grantedByOther:true,prompt:expect.stringContaining('奸佞')});
    expect(read(4).decisions).toEqual([]);
    expect(JSON.stringify(read(5).actionCards)).not.toMatch(/group-choice|距离 0|巡察：/);
    answer(5,{kind:'choosePlayers',seats:[1]});
    await night;
    expect(game.state.players.map(p=>p.alive)).toEqual([false,true,true,true,false]);
  } finally {game.close(); await night.catch(()=>{});}
});

it('实房赶尸人和奸佞连续命中，玩家与 AI 在第二次黎明才收到死讯', async () => {
  const {game,host,read,answer,start,members} = fixture(['ganshiren','slayer','monk','jianning','tixingguan']);
  await start();
  await game.dispatch({type:'enterNight'},host);
  await game.dispatch({type:'enterDay'},host);
  for (const first of [true,false]) {
    const night = game.dispatch({type:'enterNight'},host);
    try {
      await expect.poll(()=>game.pending[0]?.ownerSeat).toBe(3);
      answer(3,{kind:'choosePlayers',seats:[5]});
      await expect.poll(()=>game.pending[0]?.ownerSeat).toBe(4);
      answer(4,{kind:'choosePlayers',seats:[2]});
      await night;
      expect(read(2).players[1]!.alive).toBe(true);
      await game.dispatch({type:'enterDay'},host);
      game.syncMembers(members.filter(m=>m.seat!==2));game.syncMembers(members);
      for (const {seat,accountId} of members) {
        expect(read(seat).players[1]!.alive).toBe(first);
        expect(JSON.stringify([read(seat).actionCards,game.seatHistory(seat,accountId)])).not.toMatch(/registeredAliveBy|life\.changed|death\.resolved/);
      }
      expect(game.state.players[1]!.alive).toBe(false);
    } catch (error) { game.close(); await night.catch(()=>{}); throw error; }
  }
  game.close();
});

it('酿酒师和熊孩子的 AI 都能选未入场镇民，只有酿酒师看得到指定值',async () => {
  const roles=['niangjiushi','xionghaizi','slayer','soldier','imp'];
  const {game,host,start,plan,answer,read}=fixture(roles,[...roles,'zhifu','empath']);
  await start();
  const night=game.dispatch({type:'enterNight'},host);
  try {
    await expect.poll(()=>game.pending[0]?.ownerSeat).toBe(1);
    expect(plan(1).task).toMatchObject({kind:'chooseRole',candidates:expect.arrayContaining(['zhifu','empath'])});
    answer(1,{kind:'chooseRole',roleId:'zhifu'});
    await expect.poll(()=>read(1).decisions[0]?.type).toBe('chooseOption');
    expect(plan(1).task).toMatchObject({kind:'ability',options:[{id:'yes'},{id:'no'}]});
    answer(1,{kind:'ability',optionId:'no'});
    await expect.poll(()=>game.pending[0]?.ownerSeat).toBe(2);
    expect(plan(2).task).toMatchObject({kind:'chooseRole',candidates:expect.arrayContaining(['zhifu','empath'])});
    expect(JSON.stringify(read(2).actionCards)).not.toMatch(/酿酒师|niangjiushi|group-choice/);
    answer(2,{kind:'chooseRole',roleId:'empath'});
    await night;
  } finally {game.close();await night.catch(()=>{});}
});

it('孟婆与被选者收到不同的 AI 任务，选择失能后本人可见，孟婆看不到',async () => {
  const {game,host,start,plan,answer,read}=fixture(['mengpo','soldier','slayer','virgin','imp']);
  await start();
  await game.dispatch({type:'enterNight'},host);
  await game.dispatch({type:'enterDay'},host);
  const night=game.dispatch({type:'enterNight'},host);
  try {
    await expect.poll(()=>game.pending[0]?.ownerSeat).toBe(1);
    expect(plan(1).task).toMatchObject({kind:'choosePlayers',min:0,max:1});
    answer(1,{kind:'choosePlayers',seats:[2]});
    await expect.poll(()=>game.pending[0]?.ownerSeat).toBe(2);
    expect(plan(2).task).toMatchObject({kind:'ability',prompt:expect.stringContaining('孟婆'),options:[{id:'forget'},{id:'die'}]});
    answer(2,{kind:'ability',optionId:'forget'});
    await expect.poll(()=>game.pending[0]?.ownerSeat).toBe(5);
    expect(read(1).decisions).toEqual([]);
    expect(JSON.stringify(read(1).actionCards)).not.toMatch(/forget|permanent|abilityState/);
    answer(5,{kind:'choosePlayers',seats:[2]});
    await night;
    expect(JSON.stringify(read(2).actionCards)).toContain('abilityState');
  } finally {game.close();await night.catch(()=>{});}
});

it('戏子只在剧本中时仍给利维坦私下求死任务，白天请求后当晚真死',async () => {
  const roles=['soldier','virgin','slayer','assassin','leviathan'];
  const {game,host,start,answer,plan,player,read}=fixture(roles,[...roles,'xizi']);
  await start();
  const first=game.dispatch({type:'enterNight'},host);
  try {
    await expect.poll(()=>game.pending[0]?.ownerSeat).toBe(5);
    expect(plan(5).task).toMatchObject({kind:'ability',options:[{id:'stay'},{id:'die'}]});
    answer(5,{kind:'ability',optionId:'stay'});
    await first;
    await game.dispatch({type:'enterDay'},host);
    expect(read(5).self?.dayAbilities).toContainEqual(expect.objectContaining({role:'xiziDeath',remaining:1}));
    expect(read(1).self?.dayAbilities ?? []).toEqual([]);
    await game.dispatch({type:'privateVisit',request:{type:'xiziDeath'},intentId:'die'},player(5));
    expect(read(5).self?.dayAbilities).toContainEqual(expect.objectContaining({role:'xiziDeath',remaining:0}));
    expect(JSON.stringify(read(1).actionCards)).not.toContain('xiziDeath');
    const night=game.dispatch({type:'enterNight'},host);
    await expect.poll(()=>game.pending[0]?.ownerSeat).toBe(4);
    answer(4,{kind:'choosePlayers',seats:[]});
    await night;
    expect(game.state.players[4]?.alive).toBe(false);
    await game.dispatch({type:'enterDay'},host);
    expect(game.state.verdict?.winner).toBe('good');
  } finally {game.close();await first.catch(()=>{});}
});

it('戏子全体替换后仅给盟友送达善良座位，梼杌不补全队友或伪装',async () => {
  const {game,host,start,read}=fixture(['xizi','slayer','soldier','assassin','taowu']);
  try {
    await start();
    expect([1,2,3].map(seat=>read(seat).self?.role)).toEqual(['xizi','xizi','xizi']);
    await game.dispatch({type:'enterNight'},host);
    expect(JSON.stringify(read(2).actionCards)).toContain('alignmentPlayers');
    expect(JSON.stringify(read(5).actionCards)).not.toMatch(/alignmentPlayers|teamRecognition|evilRecognition|demonBluffs/);
  } finally {game.close();}
});

it('有戏子的利维坦请求死亡后，黎明的公开胜方与原始原因一致可追溯', async () => {
  const {game,host,start,answer,player} = fixture(['xizi','virgin','slayer','assassin','leviathan']);
  await start();
  const night=game.dispatch({type:'enterNight'},host);
  try {
    await expect.poll(()=>game.pending[0]?.ownerSeat).toBe(5);
    answer(5,{kind:'ability',optionId:'die'});
    await night;
    await game.dispatch({type:'enterDay'},host);
    expect(game.state.verdict).toMatchObject({winner:'evil',reason:expect.stringMatching(/^xizi-inverted:.+/)});
    for (const audience of [host,player(1),player(5)]) {
      const entries=journalEntriesFor(game.state.journal,audience);
      expect(JSON.stringify(entries.map(e=>e.event))).toContain(game.state.verdict!.reason);
    }
  } finally {game.close();await night.catch(()=>{});}
});

it('姑获鸟秘密继承后能完成两步任务，驱魔只阻止恶魔夜杀',async () => {
  const roles=['exorcist','soldier','slayer','niangjiushi','guhuoniao'];
  const {game,host,start,plan,answer,read,player}=fixture(roles,[...roles,'zhifu']);
  const brew=async (seat:number) => {
    await expect.poll(()=>game.pending[0]?.ownerSeat).toBe(seat);
    if (seat === 5) expect(plan(seat).task).toMatchObject({kind:'chooseRole',grantedByOther:true});
    answer(seat,{kind:'chooseRole',roleId:'zhifu'});
    await expect.poll(()=>read(seat).decisions[0]?.type).toBe('chooseOption');
    if (seat === 5) {
      const visible=JSON.stringify([plan(seat).task,read(seat).decisions,read(seat).actionCards]);
      expect(visible).not.toMatch(/酿酒师|niangjiushi/);
      expect(visible).toContain('知府');
    }
    answer(seat,{kind:'ability',optionId:'no'});
  };
  await start();
  let work=game.dispatch({type:'enterNight'},host);
  try {
    await brew(4); await work;
    await game.dispatch({type:'enterDay'},host);
    await game.dispatch({type:'nominations'},host);
    await game.dispatch({type:'nominate',nominee:4},player(1));
    work=game.dispatch({type:'startVote'},host);
    await expect.poll(()=>game.snapshot(host).voting?.id).toBeTruthy();
    const vote=game.snapshot(host).voting!;
    for (const seat of vote.order) { game.setVote(seat,vote.id,true,false); game.advanceVote(vote.id); }
    await work;
    await game.dispatch({type:'endNominations'},host);
    work=game.dispatch({type:'execute'},host);
    await expect.poll(()=>game.pending[0]?.id).toBeTruthy();
    game.answer(game.pending[0]!.id,true,true);
    await work;
    work=game.dispatch({type:'enterNight'},host);
    await brew(5);
    await expect.poll(()=>game.pending[0]?.ownerSeat).toBe(1);
    answer(1,{kind:'choosePlayers',seats:[5]});
    await work;
    expect(game.state.players.filter(p=>!p.alive).map(p=>p.seat)).toEqual([4]);
  } finally {game.close();await work.catch(()=>{});}
});
