import { expect, it } from 'vitest';
import { journalEntriesFor, statusOf } from '@ticktale/core';
import { table } from './huadeng-host.js';
import { officialInteractions } from '../src/interactions/index.js';
import { alchemistCandidates } from '../src/interactions/alchemist/ability-policy.js';

it('混沌杀死越过外来者的邪恶镇民后群毒随阵营变化，黄昏结束', async () => {
  const h = table(['hundun','saint','slayer','monk','poisoner','mayor'], [[3]]);
  const ctx = h.context(1);
  await ctx.changeAlignment(h.at(3), 'evil');
  await h.act(1);
  expect(h.at(3).alive).toBe(false);
  const poisoned = () => h.state.players.filter(p => statusOf(p).poisoned).map(p => p.seat);
  expect(poisoned()).toEqual([2,4,6]);
  await ctx.changeAlignment(h.at(2),'evil');
  await ctx.changeAlignment(h.at(5),'good');
  expect(poisoned()).toEqual([4,5,6]);
  await h.registry.get('hundun')!.hooks.onDusk!(ctx, {});
  expect(poisoned()).toEqual([]);
});

it('混沌首击被士兵挡下不会施毒', async () => {
  const h = table(['hundun','soldier','monk','poisoner','mayor'], [[2]]);
  await h.act(1);
  expect(h.at(2).alive).toBe(true);
  expect(h.state.players.some(p => statusOf(p).poisoned)).toBe(false);
});

it('和尚按转移后的目标拦截，首次阻止后下一刀能生效，玩家仅得触发私信', async () => {
  const h = table(['heshang','poisoner','banxian','imp','monk','slayer'], [[3],[2],[6]]);
  await h.act(2);
  expect(statusOf(h.at(2)).poisoned).toBe(false);
  await h.act(4);
  expect(h.at(6).alive).toBe(false);
  expect(h.info(1)).toEqual([{type:'heshangTriggered'}]);
  expect(journalEntriesFor(h.state.journal,{kind:'player',seat:1}).some(e => e.event.type === 'rule.applied')).toBe(false);
});

it('转出和尚邻座不拦截，刺客穿透不消耗触发', async () => {
  const h = table(['heshang','banxian','poisoner','imp','assassin','monk'], [[2],[4],[6]]);
  await h.act(3);
  expect(statusOf(h.at(4)).poisoned).toBe(true);
  await h.act(5);
  expect(h.at(6).alive).toBe(false);
  expect(h.info(1)).toEqual([]);
});

it('和尚拦截限的整次群毒，同夜换角不补毒，到黎明才影响悟道者和其他镇民', async () => {
  const h = table(['heshang','slayer','wudaozhe','xaan','saint','butler','imp'], ['tinker','chef']);
  await h.registry.get('wudaozhe')!.hooks.onSetup!(h.context(3));
  await h.act(4);
  expect(h.info(1)).toEqual([{type:'heshangTriggered'}]);
  expect(h.at(3).role).toBe('wudaozhe');
  await h.context(4).changeRole(h.at(5), 'soldier');
  expect(h.state.players.some(p => statusOf(p).poisoned)).toBe(false);
  h.state.phase = 'day';
  await h.registry.get('xaan')!.hooks.onDawn!(h.context(4), {});
  expect(h.at(3).role).toBe('chef');
  expect(h.state.players.filter(p => statusOf(p).poisoned).map(p => p.seat)).toEqual([1,2,3,5]);
});

it('无人拦截限时悟道者先转化，随后新镇民和原镇民一同中毒', async () => {
  const h = table(['soldier','slayer','wudaozhe','xaan','saint','butler','imp'], ['tinker','chef']);
  await h.registry.get('wudaozhe')!.hooks.onSetup!(h.context(3));
  await h.act(4);
  expect(h.at(3).role).toBe('chef');
  expect(h.state.players.filter(p => statusOf(p).poisoned).map(p => p.seat)).toEqual([1,2,3]);
});

it('诺-达鲺开局旧毒不拦截，新毒两侧一起延至黎明', async () => {
  for (const night of [1,2]) {
    const h = table(['heshang','slayer','no-dashii','monk','mayor'], [], night);
    const hooks = h.registry.get('no-dashii')!.hooks;
    await hooks.onSetup!(h.context(3));
    for (const seat of [2,4]) expect(statusOf(h.at(seat)).poisoned).toBe(night === 1);
    expect(h.info(1)).toHaveLength(night - 1);
    h.state.phase = 'day';
    await hooks.onDawn!(h.context(3), {});
    for (const seat of [2,4]) expect(statusOf(h.at(seat)).poisoned).toBe(true);
  }
});

it('蛊雕双向跳过魔术师，转向只问一次，黄昏结束毒而保留移动位置', async () => {
  const h = table(['gudiao','magician','monk','imp','slayer'], ['keep','reverse'], 1);
  const ctx = h.context(1);
  for (const [idx,seat] of [3,5,3].entries()) {
    await h.act(1);
    expect(h.info(1).at(-1)).toEqual({type:'gudiaoRole',role:h.at(seat).role});
    expect(statusOf(h.at(seat)).poisoned).toBe(true);
    await h.registry.get('gudiao')!.hooks.onDusk!(ctx, {});
    expect(statusOf(h.at(seat)).poisoned).toBe(false);
    h.state.dayNumber = idx + 1;
  }
});

it('蛊毒提供完整的邪恶蛊雕登记，食人魔获知实际转邪，换角后毒仍保留', async () => {
  const h = table(['gudiao','monk','ogre','imp','slayer'], ['keep',[2],true], 1);
  await h.act(1);
  const ctx = h.context(3);
  const reads = await ctx.registration.prepare([{player:h.at(2), reading:'role'},{player:h.at(2), reading:'alignment'}]);
  const [r,a] = reads.queries;
  expect(r!.candidates).toContainEqual({role:'gudiao',team:'minion',alignment:'evil',seat:2});
  await expect(ctx.registration.commit(reads,[{queryId:r!.id,identity:r!.candidates[1]!},{queryId:a!.id,identity:a!.actual}])).rejects.toThrow();
  await h.act(3);
  expect(h.at(3).alignment).toBe('evil');
  expect(h.info(3)).toEqual([{type:'alignment',alignment:'evil'}]);
  await ctx.changeRole(h.at(2),'soldier');
  expect(statusOf(h.at(2)).poisoned).toBe(true);
});

it('炼金术士配方须有真蛊雕，猜对后只限制恶魔当晚的选择', async () => {
  const h = table(['alchemist','gudiao','slayer','imp','monk'], ['gudiao',[3],[2]]);
  const ctx = h.context(1);
  const hooks = h.registry.get('alchemist')!.hooks;
  expect(alchemistCandidates(ctx).some(x => x.id === 'gudiao')).toBe(true);
  expect(alchemistCandidates(table(['alchemist','spy','imp'],[]).context(1)).some(x => x.id === 'gudiao')).toBe(false);
  await hooks.onSetup!(ctx);
  expect(ctx.grantedAbilities?.length ?? 0).toBe(0);
  h.state.phase = 'day';
  await hooks.onExecution!(ctx,{player:h.at(5),died:true});
  await hooks.onPublicClaim!(ctx,{player:h.at(1),claim:{type:'custom',tag:'alchemist-gudiao',text:'2'}});
  h.state.phase = 'night';
  await expect(h.act(4)).rejects.toThrow();
  await h.act(4);
  expect(h.at(2).alive).toBe(false);
});

it('和尚可挡小恶魔自杀后的接任，侍女和引路人分别读夜醒与最终选择', async () => {
  const suicide = table(['heshang','baron','slayer','imp','monk'],[[4],[2]]);
  await suicide.act(4);
  expect(suicide.at(2).role).toBe('baron');
  expect(suicide.info(1)).toEqual([{type:'heshangTriggered'}]);
  const h = table(['heshang','goon','banxian','chambermaid','yinluren','imp','poisoner'], [[3],[2],[1,5],[2]]);
  await h.context(6).changeAlignment(h.at(2),'evil');
  await h.act(7);
  expect(statusOf(h.at(2)).poisoned).toBe(false);
  expect(statusOf(h.at(7)).drunk).toBe(true);
  await h.act(4);
  await h.act(5);
  expect(h.info(4)).toEqual([{type:'wokeCount',count:2}]);
  expect(h.info(5)).toEqual([{type:'yinlurenHit',yes:true}]);
});

it('移花接木 25 人均已注册且按名单加载相克', () => {
  const roles = ['langzhong','heshang','chambermaid','fortuneteller','gambler','villageidiot','nightwatchman','gossip','banxian',
    'cannibal','mathematician','qianke','yinluren','lunatic','goon','shijie','jiubao','godfather','marionette','harpy',
    'gudiao','taotie','hundun','pukka','dianyuzhang'];
  const h = table(roles,[]);
  expect(['townsfolk','outsider','minion','demon'].map(team => roles.filter(r => h.registry.get(r)?.team === team).length)).toEqual([13,4,4,4]);
  expect(officialInteractions.forScript(roles).map(r => r.id)).toEqual(expect.arrayContaining(['yinluren-chambermaid','yinluren-mathematician']));
});
