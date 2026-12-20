import { expect, it } from 'vitest';
import { statusOf } from '@ticktale/core';
import { table } from './huadeng-host.js';

it('郎中可重复指同一名死者，仅收到词语，拒绝解释', async () => {
  const h = table(['langzhong','imp','mayor'], [[2],'夜晚',[2],'危险',[2],'死亡，指的是恶魔'],1);
  h.at(2).alive = false;
  await h.act(1);
  h.state.dayNumber++;
  await h.act(1);
  expect(h.info(1)).toEqual([{type:'langzhongWord',word:'夜晚'},{type:'langzhongWord',word:'危险'}]);
  await expect(h.act(1)).rejects.toThrow();
});

it.each([false, true])('酒保跳过邪恶、保留死亡邻座、转邪改选，处决留醉=%s', async execution => {
  const h = table(['jiubao','imp','slayer','monk','mayor'], [[3],[4]]);
  h.at(3).alive = false;
  await h.registry.get('jiubao')!.hooks.onSetup!(h.context(1));
  expect(statusOf(h.at(3)).drunk).toBe(true);
  await h.context(1).changeAlignment(h.at(3),'evil');
  expect(statusOf(h.at(3)).drunk).toBe(false);
  expect(statusOf(h.at(4)).drunk).toBe(true);
  await h.deathResolver.submit({ target: { seat: 1, alive: true }, source: 'death' as never, sourceSeat: null, tags: execution ? ['execution'] : [] });
  expect(statusOf(h.at(4)).drunk).toBe(execution);
});

it('饕餮可空选，重复类型整组无效，异类按原顺序死亡', async () => {
  const h = table(['taotie','mayor','slayer','saint','assassin','monk'], [[],[3,6],[4,3,5]]);
  await h.act(1);
  await h.act(1);
  expect(h.context(1).history.deaths).toHaveLength(0);
  await h.act(1);
  expect(h.context(1).history.deaths.map(d => d.seat)).toEqual([4,3,5]);
  expect(h.registry.get('taotie')!.setup?.outsiderDelta).toBe(1);
});

it('召唤师第二夜可以在普卡和典狱长间选择，成功后第三夜不再召唤', async () => {
  const h = table(['summoner','monk','slayer','saint','mayor'], ['dianyuzhang',[2]]);
  await h.act(1);
  expect(h.at(2)).toMatchObject({role:'dianyuzhang',alignment:'evil'});
  h.state.dayNumber++;
  await h.act(1);
  expect(h.context(1).state.summonerCreated).toBe(true);
});

it('典狱长先选新组再结算上组，莽夫致醉不擦除新组', async () => {
  const h = table(['dianyuzhang','goon','slayer','monk','assassin','saint'], [[3],[2,4],[6],[4]],1);
  await h.act(1);
  expect(h.at(3).alive).toBe(true);
  h.state.dayNumber++;
  await h.act(1);
  expect(statusOf(h.at(1)).drunk).toBe(true);
  expect(h.at(3).alive).toBe(true);
  h.state.dayNumber++;
  await h.registry.get('goon')!.hooks.onDusk!(h.context(2),{type:'dusk'});
  await h.act(1);
  expect(h.at(4).alive).toBe(false);
  expect(h.at(3).alive).toBe(true);
  expect(h.at(6).alive).toBe(true);
});

it('上组处决致死后顺序杀其余人，非空新组仍独立存储', async () => {
  const h = table(['dianyuzhang','monk','slayer','assassin','saint','mayor'], [[4,2,3],[5],[]],1);
  await h.act(1);
  h.state.phase = 'day';
  h.state.dayNumber++;
  await h.deathResolver.submit({target: {seat:2, alive:true},source:'execution' as never,sourceSeat:null,tags:['execution']});
  h.state.phase = 'night';
  await h.act(1);
  expect(h.context(1).history.deaths.map(d => d.seat)).toEqual([2,4,3]);
  expect(h.context(1).state.sentence).toEqual({night:2,seats:[5]});
  await expect(h.act(1)).rejects.toThrow();
});
