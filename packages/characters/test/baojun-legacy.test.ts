import { expect, it } from 'vitest';
import { day, table } from './huadeng-host.js';

const roles = ['baojunlegacy', 'soldier', 'chef', 'monk', 'empath', 'baron', 'slayer', 'oracle'];

it('旧版暴君首夜不行动，次夜只看首夜死亡，不计白天和本夜', async () => {
  const h = table(roles, [[5]]);
  expect(h.registry.get('baojunlegacy')!.hooks.onFirstNight).toBeUndefined();
  await day(h, 1).execute(3);
  h.state.phase = 'night';
  await h.context(6).kill(h.at(4));
  await h.act(1);
  expect(h.at(5).alive).toBe(false);
});

it('两人中士兵存活，下一夜仍可选两人；双死后可空选', async () => {
  const h = table(roles, [[2, 3], [4, 5], []]);
  await h.act(1);
  expect(h.at(2).alive).toBe(true);
  h.state.dayNumber++;
  await h.act(1);
  h.state.dayNumber++;
  await h.act(1);
  expect(h.context(1).history.deaths.map(d => d.seat)).toEqual([3, 4, 5]);
});

it.each([
  [0, []], [1, [6]], [2, [6, 7]], [3, [6, 7]],
] as const)('上夜死亡 %i 人时拒绝禁选人数', async (n, targets) => {
  const h = table(roles, [targets], 1);
  for (let i = 0; i < n; i++) await h.context(6).kill(h.at(3 + i));
  h.state.dayNumber++;
  await expect(h.act(1)).rejects.toThrow(/scripted answer did not pass validation/);
});

it('上夜其他来源造成三死时可选一人，随后可空选', async () => {
  const h = table(roles, [[7], []], 1);
  for (const seat of [3, 4, 5]) await h.context(6).kill(h.at(seat));
  h.state.dayNumber++;
  await h.act(1);
  expect(h.at(7).alive).toBe(false);
  h.state.dayNumber++;
  await h.act(1);
  expect(h.context(1).history.deaths).toHaveLength(4);
});
