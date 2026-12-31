import { expect, it } from 'vitest';
import { evaluateWinCondition, expectedSetupCompositionForSeats, randomSetupPresets, validateSetup } from '@ticktale/core';
import { officialInteractions } from '../src/interactions/index.js';
import { createOfficialRegistry } from '../src/registry.js';
import { day, table } from './huadeng-host.js';

it('梼杌仅能消耗有能力的爪牙，排除相克和用尽次数者',async () => {
  const h = table(['taowu','mastermind','assassin','witch','chef'],[[4]]);
  await h.context(3).update(d=>{d.state.usesRemaining={assassin:0};});
  await h.context(5).kill(h.at(1));
  expect(h.at(1).alive).toBe(true);
  expect(h.context(4).ability.active).toBe(false);
  expect(h.context(2).ability.active).toBe(true);
  await h.context(5).kill(h.at(1));
  expect(h.at(1).alive).toBe(false);
  expect(h.context(4).ability.active).toBe(true);
});
it('成功召来梼杌的召唤师已经用尽能力，不能替梼杌挡死',async () => {
  const h=table(['summoner','monk','soldier','chef','virgin'],[[2],'taowu'],3);
  await h.act(1);
  expect(h.at(2).role).toBe('taowu');
  await h.context(4).kill(h.at(2));
  expect(h.at(2).alive).toBe(false);
});
it('梼杌交换保留失能，另行改角则杀死被夺去能力的爪牙',async () => {
  const h = table(['taowu','poisoner','snakecharmer','engineer','monk'],[[2]]);
  await h.context(5).kill(h.at(1));
  await h.context(3).changeRoles([{seat:3,nextRole:'taowu',alignment:'evil'},{seat:1,nextRole:'snakecharmer',alignment:'good'}]);
  expect(h.at(2).alive).toBe(true);
  expect(h.context(2).ability.active).toBe(false);
  await h.context(4).changeRole(h.at(3),'imp');
  expect(h.at(2).alive).toBe(false);
});
it('街头风琴手存活时梼杌被处决，真相保留而公开回看仅宣布无人被处决',async () => {
  const h = table(['taowu','organgrinder','monk','chef','soldier'],[[2]]);
  await day(h).execute(1);
  expect(h.state.dayState.executedToday).toBe(true);
  const events = h.state.journal.entries;
  expect(events.some(e => e.audience.kind==='truth' && e.event.type==='execution.resolved')).toBe(true);
  expect(events.some(e => e.audience.kind==='public' && e.event.type==='execution.resolved')).toBe(false);
  expect(events.some(e => e.audience.kind==='public' && e.event.type==='ability.announced' && e.event.text==='无人被处决。')).toBe(true);
});
it('多名死亡戏子只反转一次且保留原胜因，例外按实际胜因判定',async () => {
  const h=table(['xizi','xizi','goblin','imp'],[]);
  h.at(1).alive=false; h.at(2).alive=false;
  const resolve = async (reason:string) => (await evaluateWinCondition(h.state,{registry:h.registry,...h.factory},
    {trigger:'death',base:{winner:'evil',reason}})).verdict;
  expect(await resolve('two-alive')).toMatchObject({winner:'good',reason:'xizi-inverted:two-alive'});
  for (const reason of ['goblin-executed','fearmonger-executed','storyteller-executed']) expect(await resolve(reason)).toMatchObject({winner:'evil',reason});
});
it('获得戏子能力即批量转化，善良互认不泄露恶魔，禁止单独换出与转邪',async () => {
  const h=table(['philosopher','recluse','chef','witch','imp'],['xizi']);
  await h.act(1);
  expect(h.state.players.map(p=>p.role)).toEqual(['xizi','xizi','xizi','witch','imp']);
  expect(h.info(2).at(-1)).toEqual({type:'alignmentPlayers',alignment:'good',players:[{seat:1},{seat:3}]});
  expect(h.info(4)).toEqual([]);
  await h.context(4).changeAlignment(h.at(1),'evil');
  expect(h.at(1).alignment).toBe('good');
  await expect(h.context(4).changeRole(h.at(2),'monk')).rejects.toThrow();
  await expect(h.context(4).grantAbility!({role:'xizi'})).rejects.toThrow();
});
it('戏子九组同场互斥并保留两组起始互斥，48 对均有已注册规则',async () => {
  const h=table(['xizi','xizi','witch','imp'],[]);
  for (const role of ['spy','godfather','eviltwin','pithag','widow','marionette','wraith','summoner','gudiao']) {
    await expect(h.context(4).changeRole(h.at(3),role)).rejects.toThrow();
  }
  await h.context(4).changeRole(h.at(4),'lordoftyphon');
  expect(h.at(4).role).toBe('lordoftyphon');
  expect(officialInteractions.all()).toHaveLength(198);
});

it('真梼杌没有恶魔信息步骤，罂粟死亡也不补，疯子扮演梼杌同样没有假信息',async () => {
  const roles=['taowu','assassin','monk','chef','poppygrower','virgin','soldier'];
  const h=table(roles,[],1);
  const system=h.registry.systemAbilities!.find(s=>s.id==='system-evil-information')!;
  const plans=()=>system.plan(h.factory.systemView()).map(p=>p.setup?.kind);
  expect(plans()).toEqual(['minionRecognition']);
  await h.context(3).kill(h.at(5));
  expect(plans()).toEqual(['minionRecognition']);
  const fake=table(['lunatic','imp','monk','chef','poisoner','virgin','soldier'],['taowu'],1);
  await fake.act(1);
  expect(fake.info(1)).toEqual([{type:'identity',role:'taowu',alignment:'evil'}]);
});

it('提线木偶被夺去能力才单向告知，认知不变',async () => {
  const h=table(['taowu','marionette','soldier','chef','virgin'],['slayer',[2]]);
  const k=await h.registry.get('marionette')!.hooks.onSetup!(h.context(2));
  expect(k).toEqual({role:'slayer',alignment:'good'});
  await h.context(3).kill(h.at(1));
  expect(h.info(1)).toEqual([{type:'playerRole',player:{seat:2},role:'marionette'}]);
  expect(h.info(2)).toEqual([]);
});

async function request(h:ReturnType<typeof table>,seat:number,script=true) {
  const ctx=h.context(seat);
  const plans=h.registry.get(ctx.self.role)!.hooks.onNightSchedule!({
    self:ctx.self,players:ctx.players,nightNumber:ctx.nightNumber,state:ctx.state,ability:ctx.ability,
    scriptRoles:ctx.scriptRoles.filter(r=>script||r.id!=='xizi'),
  }) ?? [];
  const task=plans.find(p=>p.order===396);
  if (task) await task.action(ctx);
  return !!task;
}

it('剧本没有戏子时无任务，僵怖不论是否假死都能请求真死',async () => {
  for(const spent of [false,true]) {
    const h=table(['zombuul','chef','soldier','virgin','witch'],['die']);
    if (spent) await h.context(2).kill(h.at(1));
    expect(h.at(1).alive).toBe(true);
    expect(await request(h,1,false)).toBe(false);
    await request(h,1);
    expect(h.at(1).alive).toBe(false);
  }
});
it.each([true,false])('军团先请求后全体密选，全票同意 %s',async agree=>{
  const h=table(['legion','legion','legion','soldier','chef'],['die','stay','stay','agree','agree',agree?'agree':'stay']);
  await request(h,1);
  expect(h.state.players.slice(0,3).every(p=>p.alive===!agree)).toBe(true);
  expect(h.state.journal.entries.some(e=>e.event.type==='group-choice.resolved' && e.audience.kind==='public')).toBe(false);
});

it('姑获鸟获得主谋后，自己次日被处决也延迟判胜',async () => {
  const h=table(['guhuoniao','mastermind','soldier','chef','monk'],[true]);
  await day(h,1).execute(2);
  expect(h.state.grantedAbilities).toMatchObject([{role:'mastermind',seat:1,hiddenFromOwner:true}]);
  const next=day(h,2);
  await next.execute(1);
  expect((await next.verdict()).deferred).toBe(true);
});

it.each([
  { evil: ['witch', 'imp'], others: ['chef', 'monk', 'soldier', 'virgin', 'lunatic'], minion: 1, demon: 1 },
  { evil: ['baron', 'imp'], others: ['chef', 'monk', 'recluse', 'saint', 'lunatic'], minion: 1, demon: 1 },
  { evil: ['witch', 'assassin'], others: ['lil-monsta'], minion: 2, demon: 0 },
])('八人随机预设和配比预览都将六名善良玩家替换为戏子，保留 $evil', ({ evil, others, minion, demon }) => {
  const registry = createOfficialRegistry();
  const script = { minPlayers: 8, maxPlayers: 8, roles: [...others, 'xizi', ...evil] };
  const seats = randomSetupPresets(script, 8, registry, {
    next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => [...items].reverse(),
  })!;
  expect(seats.map(p => p.role).sort()).toEqual([...evil, ...Array<string>(6).fill('xizi')].sort());
  expect(seats.some(p => p.choices)).toBe(false);
  expect(validateSetup({ script, seats, setupChoices: new Map() }, { registry }).issues).toEqual([]);
  expect(expectedSetupCompositionForSeats(8, seats, registry, script.roles)).toEqual({ townsfolk: 6, outsider: 0, minion, demon });
});

it('已替换的八人袋可以直接开局，堤丰之首和卡扎力只限制初始配置', () => {
  const {registry}=table(['xizi','witch','imp'],[]);
  const check=(roles:string[]) => validateSetup({script:{roles:[...new Set(roles)],minPlayers:8,maxPlayers:8},
    seats:roles.map((role,i)=>({seat:i+1,role}))},{registry});
  const good=Array<string>(6).fill('xizi');
  expect(check([...good,'witch','imp']).issues).toEqual([]);
  for (const id of ['lordoftyphon','kazali']) {
    expect(check([...good,'witch',id]).issues.map(i=>i.code)).toContain('setup-interaction-conflict');
  }
});

it('精神病患者的胜负对决不会替获得其能力的姑获鸟免死', async () => {
  const h=table(['guhuoniao','psychopath','soldier','chef','monk'],[true]);
  h.state.phase='day';
  await h.context(5).kill(h.at(2),{tags:['execution']});
  await day(h,2).execute(1);
  expect(h.at(1).alive).toBe(false);
});
