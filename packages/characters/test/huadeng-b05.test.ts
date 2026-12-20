import { expect, it } from 'vitest';
import { journalEntriesFor, statusOf } from '@ticktale/core';
import { table } from './huadeng-host.js';

it('半仙转移保护到自己也合法，次夜不能再选半仙，本席只收原选', async () => {
  const h = table(['devilsadvocate','banxian','imp','monk','slayer'], [[2],[1],[2]]);
  await h.act(1);
  expect(h.context(1).state.devilsAdvocate).toEqual({lastTarget:2, protectedTarget:1});
  const events = journalEntriesFor(h.state.journal,{kind:'player',seat:1}).map(e => e.event);
  expect(events).toContainEqual(expect.objectContaining({type:'choice.made',selection:{seats:[2]}}));
  expect(events.some(e => e.type === 'rule.applied' || e.type === 'ruling.made')).toBe(false);
  expect(h.context(3).history.nightInteractions).toContainEqual({actor:1,target:1,alignment:'evil',kind:'choice'});
  expect(h.context(3).history.nightInteractions.some(e => e.target === 2)).toBe(false);
  h.state.dayNumber++;
  await expect(h.act(1)).rejects.toThrow();
});

it('占卜师的回执只显示原选两人，是非按转移后的恶魔判定', async () => {
  const h = table(['fortuneteller','banxian','imp','monk','slayer'], [[5],[2,4]]);
  await h.act(1);
  expect(h.info(1)).toEqual([{type:'demonAmongTwo',players:[{seat:2},{seat:4}],yes:true}]);
  expect(h.context(1).history.nightInteractions.map(e => e.target)).toEqual([3,4]);
});

it('管家仍参考原主人，恐惧之灵按最终目标判断是否重复公告', async () => {
  const h = table(['butler','banxian','imp','fearmonger','slayer'], [[2],[3],[2],[3],[3]]);
  await h.act(1);
  expect(h.context(1).state.butler).toMatchObject({master:{seat:2}});
  await h.act(4);
  h.state.dayNumber++;
  await h.act(4);
  expect(h.state.journal.entries.filter(e => e.event.type === 'ability.announced')).toHaveLength(1);
});

it('侍女双选不能重复，无可用替代保留原选', async () => {
  const h = table(['chambermaid','banxian','imp','monk','slayer'], [[2,3]]);
  await h.act(1);
  expect(h.context(1).history.redirectedActors).toEqual([]);
  expect(h.context(1).history.nightInteractions.map(e => e.target)).toEqual([2,3]);
});

it('两项分别转移，数学家只计一次，不能再转给使节', async () => {
  const count = { type: 'abilityMalfunctionCount', count: 1 };
  const h = table(['chambermaid','banxian','imp','shijie','poisoner','mathematician'], [[2,3],[4],{ reference: count, message: count }]);
  await h.act(1);
  expect(h.context(1).history.redirectedActors).toEqual([1]);
  expect(h.context(1).history.nightInteractions.map(e => e.target)).toEqual([5,4]);
  await h.act(6);
  expect(h.info(6)).toContainEqual({type:'abilityMalfunctionCount',count:1});
});

it('半仙转入邪恶莽夫，莽夫响应最终选择并让选择者醉酒', async () => {
  const h = table(['monk','goon','banxian','imp','slayer'], [[3],[2]]);
  await h.context(4).changeAlignment(h.at(2),'evil');
  await h.act(1);
  expect(h.at(2).alignment).toBe('good');
  expect(statusOf(h.at(1)).drunk).toBe(true);
});

it('掮客换目标后按最新阵营判断，阵营分离后停止转移', async () => {
  const h = table(['qianke','mayor','slayer','poisoner','imp','monk'], [[2,3],[3],[3]]);
  await h.act(1);
  await h.act(4);
  expect(statusOf(h.at(2)).poisoned).toBe(true);
  expect(statusOf(h.at(3)).poisoned).toBe(false);
  await h.context(4).changeAlignment(h.at(2),'evil');
  await h.context(4).changeAlignment(h.at(2),'good');
  expect(h.context(1).state.pair).toBeUndefined();
  await h.act(5);
  expect(h.at(3).alive).toBe(false);
});

it('半仙和掮客竞争由主持选择来源，每个目标至多替换一次', async () => {
  const h = table(['qianke','mayor','slayer','poisoner','imp','monk'], [[2,3],[4],[2],[1]]);
  await h.act(1);
  await h.context(6).changeRole(h.at(2), 'banxian');
  await h.act(4);
  await h.act(5);
  expect(h.at(3).alive).toBe(false);
  expect(h.at(2).alive).toBe(true);
});

it.each(['shabaloth','po'])('分步选择的 %s 排除原选，不向本人透露实际击杀对象', async role => {
  const h = table([role,'banxian','monk','poisoner','slayer','saint'], [
    ...(role === 'po' ? [[]] : []), [2], [4], [4], ...(role === 'po' ? [[3]] : []),
  ]);
  if (role === 'po') { await h.act(1); h.state.dayNumber++; }
  await h.act(1);
  expect(h.at(2).alive).toBe(true);
  expect(h.at(4).alive).toBe(false);
  const own = journalEntriesFor(h.state.journal,{kind:'player',seat:1})
    .flatMap(({event}) => event.type === 'choice.made' && 'seats' in event.selection ? event.selection.seats : []);
  expect(own.slice(0,2)).toEqual([2,4]);
});

it('死使节可放弃，触发后当夜不再转移', async () => {
  const h = table(['shijie','poisoner','monk','imp','slayer'], [[4],[],[4],[1],[4]]);
  h.at(1).alive = false;
  const choose = () => h.context(3).choose.player({ prompt: '单选', candidates: h.context(3).players });
  expect((await choose()).seat).toBe(4);
  expect((await choose()).seat).toBe(1);
  expect((await choose()).seat).toBe(4);
});

it('刺客与鸩直接命中半仙，痢蛭宿主和相应中毒均不转移', async () => {
  const h = table(['assassin','banxian','imp','monk'], [[2]]);
  await h.act(1);
  expect(h.at(2).alive).toBe(false);
  const z = table(['zhen','banxian','imp','monk'], ['banxian']);
  await z.act(1);
  expect(z.at(2).alive).toBe(false);
  expect(statusOf(z.at(2)).poisoned).toBe(true);
  const l = table(['lleech','banxian','shijie','qianke','poisoner'], [[2]], 1);
  await l.act(1);
  expect(statusOf(l.at(2)).poisoned).toBe(true);
  expect(l.context(1).history.redirectedActors).toEqual([]);
  const pair = table(['lleech','monk','slayer','qianke','poisoner'], [[2,3],[2]], 1);
  await pair.act(4);
  await pair.act(1);
  expect(statusOf(pair.at(2)).poisoned).toBe(true);
  expect(statusOf(pair.at(3)).poisoned).toBe(false);
  const envoy = table(['lleech','monk','slayer','shijie','poisoner'], [[5]], 1);
  await envoy.act(1);
  expect(statusOf(envoy.at(5)).poisoned).toBe(true);
  expect(envoy.context(4).state.redirectNight).toBeUndefined();
});
