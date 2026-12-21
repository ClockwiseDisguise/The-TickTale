import { expect, it, vi } from 'vitest';
import { journalEntriesFor, statusOf } from '@ticktale/core';
import { table } from './huadeng-host.js';

it('赶尸人越过外来者，弄臣首次免死不消耗。再中刀只揭晓，复活后不再隐藏', async () => {
  const h = table(['ganshiren','saint','fool','imp','monk','slayer'],[[3]]);
  const ctx = h.context(4);
  const hit = () => ctx.kill(h.at(3),{tags:['demon-ability']});
  await hit();
  expect(h.at(3).alive).toBe(true);
  await hit();
  expect(h.at(3)).toMatchObject({alive:false,registeredAlive:true});
  expect(ctx.players[2]).toMatchObject({alive:true,actualAlive:false});
  await ctx.kill(h.at(1));
  expect(h.at(3).registeredAlive).toBe(true);
  expect(ctx.players[2]!.alive).toBe(false);
  const gateway = vi.spyOn(h.gateway,'open');
  const victim = await ctx.choose.player({prompt:'选择玩家', candidates:ctx.players.map(({seat,alive})=>({seat,alive}))});
  expect(gateway.mock.calls[0]![0].question).toMatchObject({candidates:expect.arrayContaining([{seat:3,alive:true}])});
  expect(victim).toEqual({seat:3,alive:false});
  expect((await hit()).actuallyDied).toEqual([]);
  expect(h.at(3).registeredAlive).toBeUndefined();
  expect(h.at(3).votes).toBe(1);
  await ctx.revive(h.at(1));
  await ctx.revive(h.at(3));
  await hit();
  if (h.at(3).alive) await hit();
  expect(h.at(3).alive).toBe(false);
  expect(h.at(3).registeredAlive).toBeUndefined();
});

it('守鸦人真实死亡不醒，公开死亡模拟收信，不重复触发真实死亡', async () => {
  const info = {type:'playerRole',player:{seat:3},role:'soldier'};
  const h = table(['ganshiren','ravenkeeper','monk','imp','slayer'],[[3],info]);
  const ctx = h.context(4);
  await ctx.kill(h.at(2));
  expect(h.info(2)).toEqual([]);
  await ctx.kill(h.at(2));
  expect(h.info(2)).toEqual([info]);
  expect(h.state.journal.entries.filter(({event:e})=>e.type === 'life.changed' && e.seat === 2)).toHaveLength(1);
});

it('宠妃只可破例一次，选择免毒后下一次毒生效，其他座位无私信', async () => {
  const h = table(['chongfei','poisoner','imp','monk','slayer'],[[1],true,[1]]);
  await h.act(2);
  expect(statusOf(h.at(1)).poisoned).toBe(false);
  expect(h.info(1)).toEqual([{type:'chongfeiException',effect:'poisoned'}]);
  expect(journalEntriesFor(h.state.journal,{kind:'player',seat:2}).some(({event}) => event.type === 'information.received')).toBe(false);
  await h.act(2);
  expect(statusOf(h.at(1)).poisoned).toBe(true);
  expect(h.info(1)).toHaveLength(1);
});

it('宠妃对暂停的醉毒在真正恢复时才有一次破例机会', async () => {
  const h = table(['chongfei','poisoner','imp','monk','slayer'],[true]);
  const ctx = h.context(2);
  let id!: import('@ticktale/core').EffectId;
  await ctx.update(d => {
    id = d.effects.create({kind:'drunk',target:1});
    d.effects.suspend(id,{reason:'source-impaired'});
  });
  expect(h.info(1)).toEqual([]);
  await ctx.update(d => {d.effects.resume(id,{reason:'source-impaired'});});
  expect(statusOf(h.at(1)).drunk).toBe(false);
  expect(h.info(1)).toEqual([{type:'chongfeiException',effect:'drunk'}]);
});

it('宠妃已醉酒无权干预死亡，清醒白天可免死但不能再挡第二次', async () => {
  for (const drunk of [true,false]) {
    const h = table(['chongfei','poisoner','imp','monk','slayer'],[!drunk]);
    h.state.phase = 'day';
    if (drunk) await h.context(2).update(d=>{d.effects.create({kind:'drunk',target:1});});
    await h.context(3).kill(h.at(1));
    expect(h.at(1).alive).toBe(!drunk);
    expect(h.info(1)).toEqual(drunk ? []:[{type:'chongfeiException',effect:'death'}]);
    if (!drunk) { await h.context(3).kill(h.at(1)); expect(h.at(1).alive).toBe(false); }
  }
});

it('奸佞白天与当夜死亡爪牙依次自己选，善良才死，授权不串座', async () => {
  const h = table(['jianning','poisoner','baron','monk','slayer','soldier','saint'],[[3],[4],[1]]);
  h.state.phase = 'day';
  await h.context(5).kill(h.at(2));
  h.state.phase = 'night';
  await h.act(1);
  await h.registry.get('jianning')!.hooks.onNightResolve!(h.context(1),{nightNumber:2,wake:'completed'});
  expect(h.state.players.map(p=>p.alive)).toEqual([true,false,false,false,true,true,true]);
  for (const seat of [2,3]) {
    const entries = journalEntriesFor(h.state.journal,{kind:'player',seat});
    const choices = entries.filter(({event})=>event.type === 'choice.made');
    expect(choices.map(({event})=>event)).toMatchObject([{chooserSeat:seat,grantedByOther:true,choiceContext:'奸佞'}]);
  }
});

it('奸佞在死时或自身行动时中毒均取消，单纯压制唤醒保留追加选择', async () => {
  for (const phase of ['death','resolve','wake']) {
    const h = table(['jianning','baron','poisoner','monk','slayer'],phase === 'wake' ? [[4]] : []);
    const poison = async () => h.context(3).update(d=>{d.effects.create({kind:'poisoned',target:1});});
    if (phase === 'death') await poison();
    await h.context(5).kill(h.at(2));
    if (phase === 'resolve') await poison();
    await h.registry.get('jianning')!.hooks.onNightResolve!(h.context(1),{nightNumber:2,wake:'suppressed'});
    expect(h.at(4).alive).toBe(phase !== 'wake');
  }
});

it('死亡后换角仍由原爪牙选择，奸佞的追加攻击不受士兵免疫',async () => {
  const h = table(['jianning','baron','soldier','monk','slayer'],[[3]]);
  await h.context(5).kill(h.at(2));
  await h.context(5).changeRole(h.at(2),'chef');
  await h.registry.get('jianning')!.hooks.onNightResolve!(h.context(1),{nightNumber:2,wake:'suppressed'});
  expect(h.at(3).alive).toBe(false);
});

it.each(['gudiao','humeiniang','ganshiren','yangguren'])('瘟疫医生改授爪牙并私告 %s',async role => {
  const h = table(['plaguedoctor','assassin','imp','chef','monk','soldier'],[role,[2]]);
  await h.context(3).kill(h.at(1));
  expect(h.context(2).abilityIsEffective(h.at(2),role)).toBe(true);
  expect(h.info(2)).toContainEqual({type:'abilityGrant',role,direction:'received'});
  expect(h.info(3)).toEqual([]);
});
