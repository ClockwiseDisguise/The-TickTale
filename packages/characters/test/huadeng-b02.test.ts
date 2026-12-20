import { describe, expect, it } from 'vitest';
import { statusOf } from '@ticktale/core';
import { table } from './huadeng-host.js';

describe('引路人', () => {
  const roles = ['yinluren', 'soldier', 'baojun', 'poisoner', 'mathematician', 'chambermaid'];
  it('保护挡下的选择及邪恶玩家的非选择效果都算，披露身份不算', async () => {
    const h = table(roles, [[2], [2, 5]]);
    await h.act(3);
    expect(h.at(2).alive).toBe(true);
    await h.act(1);
    expect(h.info(1)).toEqual([{ type: 'yinlurenHit', yes: true }]);
    const other = table(roles, [[5]]);
    await other.context(4).update(d => { d.effects.create({ target: 5, kind: 'poisoned' }); });
    await other.act(1);
    expect(other.info(1)).toEqual([{ type: 'yinlurenHit', yes: true }]);
    const notice = table(roles, [[2]]);
    await notice.context(4).informPlayer(notice.at(2), { type: 'kingKnown', player: { seat: 6 } });
    await notice.act(1);
    expect(notice.info(1)).toEqual([{ type: 'yinlurenHit', yes: false }]);
  });
  it('诺-达鲺当夜新毒影响查验，数学家当晚将被持续毒影响也可预判', async () => {
    const h = table(['no-dashii','monk','yinluren','imp','mathematician'], [[2]]);
    await h.registry.get('no-dashii')!.hooks.onSetup!(h.context(1));
    await h.act(3);
    expect(h.info(3)).toEqual([{type:'yinlurenHit',yes:true}]);
    const next = table(['no-dashii','monk','yinluren','imp','mathematician'], [[5]]);
    await next.registry.get('no-dashii')!.hooks.onSetup!(next.context(1));
    next.state.dayNumber++;
    await next.act(3);
    expect(next.info(3)).toEqual([{type:'yinlurenHit',yes:true}]);
  });

  it('侍女能预测引路人与数学家的唤醒，空选和选自己都不受理', async () => {
    const h = table(roles, [[1, 5]]);
    await h.act(6);
    expect(h.info(6)).toEqual([{ type: 'wokeCount', count: 2 }]);
    await expect(table(roles, [[]]).act(1)).rejects.toThrow();
    await expect(table(roles, [[1]]).act(1)).rejects.toThrow();
  });
});

it('方士选当夜即获知角色，后续不再收信，局中不能选过去', async () => {
  const roles = ['fangshi', 'chef', 'imp', 'poisoner', 'monk'];
  const h = table(roles, ['2', [3, 2]], 2);
  h.at(2).alive = false;
  await h.act(1);
  h.state.dayNumber++;
  await h.act(1);
  expect(h.info(1)).toEqual([{ type: 'fangshiRoles', roles: ['imp', 'chef'] }]);
  await expect(table(roles, ['1'], 2).act(1)).rejects.toThrow();
});

it('方士在可用标记数之后才入场，须先由主持决定如何处理', async () => {
  const h = table(['fangshi','imp','slayer'], ['4',false], 4);
  await h.act(1);
  expect(h.info(1)).toHaveLength(0);
  expect(h.context(1).state.fangshiSent).toBe(true);
  expect(h.state.journal.entries.some(({event}) => event.type === 'ruling.made' && event.answer === false)).toBe(true);
});

it('鸩跳过保留机会，自选先中毒，罂粟种植者不受毒但仍死亡', async () => {
  const roles = ['zhen', 'poppygrower', 'imp', 'poisoner', 'monk'];
  const h = table(roles, [null, 'zhen']);
  await h.act(1);
  h.state.dayNumber++;
  await h.act(1);
  expect(h.at(1).alive).toBe(true);
  expect(statusOf(h.at(1)).poisoned).toBe(true);
  expect(h.context(1).state.usesRemaining?.zhen).toBe(0);
  const poppy = table(roles, ['poppygrower']);
  await poppy.act(1);
  expect(statusOf(poppy.at(2)).poisoned).toBe(false);
  expect(poppy.at(2).alive).toBe(false);
});

it('暴君只在亲自杀死爪牙邻座后奖励下夜零至两次攻击', async () => {
  const h = table(['baojun', 'chef', 'poisoner', 'soldier', 'monk', 'empath', 'oracle'], [[4], [2], [], [5]]);
  await h.act(1);
  expect(h.context(1).state.baojunBonus).toBeUndefined();
  h.state.dayNumber++;
  await h.act(1);
  h.state.dayNumber++;
  await h.act(1);
  expect(h.at(5).alive).toBe(true);
  h.state.dayNumber++;
  await h.act(1);
  expect(h.at(5).alive).toBe(false);
});
