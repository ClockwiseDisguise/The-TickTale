import { describe, expect, it } from 'vitest';
import { table } from './huadeng-host.js';
import { boffinGoodCandidates } from '../src/interactions/boffin/ability-policy.js';

describe('华灯 B11 · 按角色约束信息', () => {
  it('熊孩子选空角，后来入场者在黄昏前获得错误信息', async () => {
    const h = table(['xionghaizi','soldier','monk','imp'], ['empath',{type:'evilNeighborCount',count:2}]);
    await h.act(1);
    await h.context(1).changeRole(h.at(2), 'empath');
    await h.act(2);
    expect(h.info(2)).toEqual([{type:'evilNeighborCount',count:2}]);
    await h.registry.get('xionghaizi')!.hooks.onDusk!(h.context(1),{});
    await h.act(2);
    expect(h.info(2).at(-1)).toEqual({type:'evilNeighborCount',count:0});
  });
  it('酿酒师按角色跨夜保留最后一份答案，第三方告知不消费，指定值可与涡流的真值相同', async () => {
    const h = table(['niangjiushi','empath','monk','vortox'], ['empath','0','empath','1',{type:'evilNeighborCount',count:2}]);
    await h.act(1);
    h.state.dayNumber++;
    await h.act(1);
    await h.context(3).informAbilityPlayer(h.at(2),{type:'nightwatchmanKnown',player:{seat:3}});
    await h.act(2);
    await h.act(2);
    expect(h.info(2)).toEqual([{type:'nightwatchmanKnown',player:{seat:3}},{type:'evilNeighborCount',count:1},{type:'evilNeighborCount',count:2}]);
    expect(h.info(1)).toEqual([]);
  });
  it('多名同角只有第一名收信者消费', async () => {
    const h = table(['niangjiushi','villageidiot','villageidiot','imp'], ['villageidiot','evil',[2],[2],[2]]);
    await h.act(1);
    // The first real Village Idiot is drunk. The answer still applies exactly once.
    await h.act(2); await h.act(3);
    expect(h.info(2).at(-1)).toMatchObject({alignment:'evil'});
    expect(h.info(3).at(-1)).toMatchObject({alignment:'good'});
  });
});

describe('华灯 B11 · 悟道者', () => {
  it('以未在场外来者行动，邪恶选择后先变身，原行动再改角色也只告知一次',async () => {
    const h = table(['wudaozhe','pithag','imp','chef'],['recluse',[1],'monk']);
    const knowledge = await h.registry.get('wudaozhe')!.hooks.onSetup!(h.context(1));
    expect(knowledge).toEqual({role:'recluse',alignment:'good'});
    const ctx = h.context(2);
    await ctx.action.run('transform',async () => {
      const p = await ctx.choose.player({prompt:'目标',candidates:ctx.players});
      expect(h.at(1).role).toBe('monk');
      expect(h.info(1)).toEqual([]);
      const changed = await ctx.changeRoles([{seat:p.seat,nextRole:'tinker'}]);
      await ctx.informPlayer(p,{type:'identity',...changed.get(1)!});
    });
    expect(h.info(1)).toEqual([{type:'identity',role:'tinker',alignment:'good'}]);
  });
  it('白天被影响后入夜才通知，村夫三枚上限和醉酒共用现有实现',async () => {
    const h = table(['wudaozhe','villageidiot','villageidiot','imp'],['villageidiot',[1]]);
    h.state.phase = 'day';
    const ctx = h.context(4);
    await ctx.interceptInfluence!([h.at(1)]);
    expect(h.at(1).role).toBe('villageidiot');
    expect(h.context(1).self.status.drunk).toBe(true);
    expect(h.info(1)).toEqual([]);
    h.state.phase = 'night';
    await h.factory.flushIdentities!();
    expect(h.info(1)).toEqual([{type:'identity',role:'villageidiot',alignment:'good'}]);
  });
  it('初始邻毒不转化，局中产生诺-达鲺则先转化再中毒',async () => {
    const initial = table(['wudaozhe','no-dashii','chef','monk'],[],1);
    await initial.registry.get('no-dashii')!.hooks.onSetup!(initial.context(2));
    expect(initial.at(1).role).toBe('wudaozhe');
    expect(initial.context(1).self.status.poisoned).toBe(true);
    const later = table(['wudaozhe','imp','chef','monk'],['empath']);
    await later.context(2).changeRole(later.at(2),'no-dashii');
    expect(later.at(1).role).toBe('empath');
    expect(later.context(1).self.status.poisoned).toBe(true);
  });
});

it.each([
  ['xionghaizi','imp',['zhifu'],true],
  ['niangjiushi','imp',['zhifu','no'],false],
  ['niangjiushi','vortox',['zhifu','no'],false],
  ['vortox','imp',[],true],
] as const)('%s 与 %s 作用于同一条知府信息', async (source,demon,decisions,yes) => {
  const h = table([source,'zhifu',demon,'monk'],[...decisions]);
  if (source !== 'vortox') await h.act(1);
  await h.act(2);
  expect(h.info(2)).toEqual([{type:'zhifuDeath',yes}]);
});

it('酿酒师选择时中毒，清醒后仅真实角色消费，哲学家不受影响',async () => {
  const h = table(['niangjiushi','zhifu','philosopher','imp'],['zhifu','yes']);
  let id!:import('@ticktale/core').EffectId;
  await h.context(4).update(d=>{id=d.effects.create({kind:'poisoned',target:1});});
  await h.act(1);
  await h.context(4).update(d=>{d.effects.end(id);});
  const grant=await h.context(3).grantAbility!({role:'zhifu'});
  const borrowed=h.factory.buildNightContext({owner:h.at(3),role:grant.role,granted:grant,night:h.context(3).night,nightNumber:2});
  await h.registry.get('zhifu')!.hooks.onNight!(borrowed);
  await h.act(2);
  expect(h.info(3)).toEqual([{type:'zhifuDeath',yes:false}]);
  expect(h.info(2)).toEqual([{type:'zhifuDeath',yes:true}]);
});

it('熊孩子只限制相互冲突的这一次真值替换，下一夜正常给出真值',async () => {
  const h = table(['niangjiushi','zhifu','xionghaizi','imp'],['zhifu','no','zhifu']);
  await h.act(1); await h.act(3); await h.act(2);
  await h.registry.get('xionghaizi')!.hooks.onDusk!(h.context(3),{});
  h.state.dayNumber++;
  await h.act(2);
  expect(h.info(2)).toEqual([{type:'zhifuDeath',yes:true},{type:'zhifuDeath',yes:false}]);
});

it('科学怪人的候选和实际授予均禁止悟道者',async () => {
  const h=table(['boffin','chef','imp','mathematician'],[]);
  const ctx=h.context(1);
  expect(boffinGoodCandidates(ctx).map(r=>r.id)).not.toContain('wudaozhe');
  await expect(ctx.grantAbility!({seat:3,role:'wudaozhe'})).rejects.toThrow('forbidden ability grant');
  expect(h.state.grantedAbilities ?? []).toHaveLength(0);
});

it('数学家能区分悟道者模拟能力的正常结果与异常结果',async () => {
  const h=table(['wudaozhe','mathematician','imp','monk'],[]);
  const sim=h.context(1).simulate('puzzlemaster',['wudaozhe','simulatedState']);
  for (const seat of [3,4]) await sim.action.run('information',async () => {
    await sim.inform({type:'puzzlemasterDemon',player:{seat}});
    sim.action.resolve({outcome:'ineffective',referenceMessage:{type:'puzzlemasterDemon',player:{seat:3}}});
  });
  const evidence=await h.context(2).interactions.malfunctions();
  expect(evidence.filter(e=>e.seat===1).map(e=>e.certainty)).toEqual(['normal','automatic']);
});
