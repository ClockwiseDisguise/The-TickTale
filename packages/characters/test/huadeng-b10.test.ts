import { expect, it } from 'vitest';
import { createDayBus, evaluateWinCondition, statusOf, type NightAction } from '@ticktale/core';
import { executeSeat } from '../../core/src/day/execution.js';
import { officialInteractions } from '../src/interactions/index.js';
import { table } from './huadeng-host.js';

function day(h: ReturnType<typeof table>, number=2) {
  h.state.dayNumber = number;
  h.state.phase = 'day';
  const deps = {registry:h.registry,...h.factory};
  const bus = createDayBus(h.state,deps);
  return {
    execute:(seat:number,nominator?:number) => executeSeat(h.state,seat,{registry:h.registry,bus,deathResolver:h.deathResolver},nominator),
    verdict:() => evaluateWinCondition(h.state,deps,{trigger:'execution'}),
  };
}

it('巡察两者同时存活才保护，锁座不受换角影响，次夜两个旧角色均不能再选', async () => {
  for (const dead of [false,true]) {
    const h = table(['xuncha','monk','slayer','imp','saint'],['monk','slayer','slayer','saint','monk']);
    h.at(3).alive = !dead;
    await h.act(1);
    await h.context(4).changeRole(h.at(2),'poisoner');
    await h.context(4).kill(h.at(2));
    expect(h.at(2).alive).toBe(!dead);
    day(h);
    await h.context(4).kill(h.at(2));
    expect(h.at(2).alive).toBe(false);
    h.state.phase = 'night';
    await expect(h.act(1)).rejects.toThrow();
    await expect(h.act(1)).rejects.toThrow();
  }
});

it('巡察选莽夫照常触发先选反应，醉酒不施加保护', async () => {
  const h = table(['xuncha','goon','slayer','imp','saint'],['slayer','goon']);
  await h.act(1);
  expect(statusOf(h.at(1)).drunk).toBe(true);
  await h.context(4).kill(h.at(3));
  expect(h.at(3).alive).toBe(false);
});

it('锦衣卫在白天替死并当场公告，已有保护不消耗，自己免死时无效', async () => {
  const h = table(['jinyiwei','soldier','imp','slayer','saint'],[[2],[2]]);
  await h.act(1);
  await h.act(3);
  expect(h.at(1).alive).toBe(true);
  expect((await day(h).execute(2,4)).died).toBe(false);
  expect(h.at(1).alive).toBe(false);
  expect(h.state.journal.entries.filter(({event})=>event.type==='life.announced').map(({event})=>event)).toMatchObject([{seat:1,alive:false}]);
  const w = table(['jinyiwei','xuncha','imp','slayer','saint'],[[5],'jinyiwei','slayer',[5]]);
  await w.act(1);
  await w.act(2);
  await w.act(3);
  expect(w.at(1).alive).toBe(true);
  expect(w.at(5).alive).toBe(false);
});

it('锦衣卫护住初次跳转的方古，外来者与锦衣卫死亡，原方古保留跳转机会', async () => {
  for (const seat of [2,4]) {
    const h = table(['jinyiwei','fanggu','saint','slayer','monk'],[[seat],[3]]);
    await h.act(1);
    await h.act(2);
    const saved = seat===2;
    expect(h.at(1).alive).toBe(!saved);
    expect(h.at(2).alive).toBe(saved);
    expect(h.at(3)).toMatchObject(saved ? {alive:false,role:'saint'}:{alive:true,role:'fanggu',alignment:'evil'});
    expect(!!h.context(2).gameFlags.get('fanggu.jumpUsed')).toBe(!saved);
  }
});

it('打更人零距离将自己的死延至夜末，整夜免死期间锦衣卫不代死', async () => {
  const h = table(['dagengren','jinyiwei','slayer','imp','monk'],['0',[1],[1],[3],true]);
  const ctx = h.context(1);
  const queue: NightAction[] = [];
  await h.registry.get('dagengren')!.hooks.onNight!({...ctx,night:{...ctx.night,insert:action=>{queue.push(action);}}});
  await h.act(2);
  await h.act(4);
  await h.act(4);
  expect(h.state.players.every(p=>p.alive)).toBe(true);
  expect(queue).toHaveLength(1);
  await queue[0]!(h.context(1));
  expect(h.state.players.filter(p=>!p.alive).map(p=>p.seat)).toEqual([1]);
});

it('打更人计算死者座次，猜错或首击穿透不能再挡，先打中免死者不占首死',async () => {
  for (const mode of ['miss','pierce','ward','hit']) {
    const h = table(['dagengren','soldier','slayer','imp','monk','assassin'],['2']);
    if (mode==='hit') h.at(2).alive=false;
    await h.act(1);
    if (mode==='miss') await h.context(4).kill(h.at(6));
    if (mode==='ward') await h.context(4).kill(h.at(2),{tags:['demon-ability']});
    await h.context(6).kill(h.at(3),{tags:mode==='pierce'?['pierce']:[]});
    await h.context(4).kill(h.at(5));
    expect([h.at(3).alive,h.at(5).alive]).toEqual(Array(2).fill(mode==='ward'||mode==='hit'));
  }
});

it('穷奇常规、首击受保护、压制唤醒及特殊击杀，与赶尸人重叠只藏一次',async () => {
  for (const mode of ['regular','protected','suppressed','special']) {
    const h = table(['qiongqi','saint','ganshiren','slayer','monk','soldier','chef'],
      mode==='suppressed'?[[5]]:mode==='special'?[[4],[5]]:mode==='protected'?[[6]]:[[5]]);
    if (mode!=='regular') {
      h.state.phase='day';
      await h.context(5).kill(h.at(2));
      h.state.phase='night';
    }
    if (mode!=='suppressed') await h.act(1);
    await h.registry.get('qiongqi')!.hooks.onNightResolve!(h.context(1),{nightNumber:2,wake:mode==='suppressed'?'suppressed':'completed'});
    expect(h.at(5).alive).toBe(mode==='protected');
    expect(h.at(6).alive).toBe(true);
    expect(!!h.at(4).registeredAlive).toBe(mode==='special');
    if (mode==='special') {
      expect(h.at(4).registeredAliveBy?.role).toBe('qiongqi');
      await h.context(3).kill(h.at(1));
      expect(h.context(3).players[3]!.alive).toBe(false);
      expect(h.at(4).registeredAlive).toBe(true);
      await h.context(3).kill(h.at(4));
      expect(h.at(4).registeredAlive).toBeUndefined();
    }
  }
});

it('活尸再受击只揭晓，不触发方古、锦衣卫或打更人的首次致死',async () => {
  const h = table(['qiongqi','saint','fanggu','jinyiwei','dagengren','slayer'],[[2],'1',[2]]);
  await h.context(1).kill(h.at(2),{concealWhileActive:true});
  await h.act(4);
  await h.act(5);
  await h.act(3);
  expect(h.at(2)).toMatchObject({alive:false,role:'saint'});
  expect(h.at(2).registeredAlive).toBeUndefined();
  expect(h.at(3).alive && h.at(4).alive).toBe(true);
  expect(h.context(3).gameFlags.get('fanggu.jumpUsed')).toBeUndefined();
  await h.context(1).kill(h.at(6));
  expect(h.at(6).alive).toBe(true);
});

it('公开处决首死隐藏只显示未死，第二次揭晓只公告一次',async () => {
  const h=table(['ganshiren','monk','slayer','imp','soldier'],[]);
  const first=await day(h).execute(2,3);
  expect(first.died).toBe(false);
  expect(h.at(2)).toMatchObject({alive:false,registeredAlive:true});
  expect(h.state.journal.entries.some(({event})=>event.type==='life.announced')).toBe(false);
  const second=await day(h,3).execute(2,4);
  expect(second.died).toBe(true);
  expect(second.outcome.actuallyDied).toEqual([]);
  expect(h.state.journal.entries.filter(({event})=>event.type==='life.announced')).toHaveLength(1);
});

for (const demon of ['riot','leviathan']) for (const guard of ['heshang','xuncha','dagengren']) {
  it(demon+' 提名处决 '+guard+' 保护范围内外的玩家分别裁决',async () => {
    for (const seat of [2,4]) {
      const h = table([guard,'slayer','monk','chef',demon,'saint'],guard==='xuncha'?['slayer','monk']:guard==='dagengren'?['1']:[]);
      if (guard!=='heshang') await h.act(1);
      const d = day(h);
      await d.execute(seat,5);
      const verdict = (await d.verdict()).verdict;
      if (seat===2) expect(verdict).toMatchObject({winner:'good',reason:demon+'-'+guard});
      else expect(verdict).toBeNull();
    }
  });
}

it('寄梦他乡全表加载，瘟疫医生按剧本匹配两项转授',()=>{
  const roles = ['qintianjian','yinyangshi','dianxiaoer','empath','dreamer','yinluren','villageidiot','exorcist','undertaker','gossip',
    'geling','chongfei','banxian','nichen','acrobat','plaguedoctor','barber','gudiao','cerenovus','assassin','ganshiren','dianyuzhang','jianning','hundun','kazali'];
  const h = table(roles,[]);
  expect(h.state.players).toHaveLength(25);
  expect(['townsfolk','outsider','minion','demon'].map(team=>roles.filter(id=>h.registry.get(id)?.team===team).length)).toEqual([14,3,4,4]);
  expect(officialInteractions.forScript(roles).map(r=>r.id)).toEqual(expect.arrayContaining(['plague-doctor-gudiao','plague-doctor-ganshiren']));
});
