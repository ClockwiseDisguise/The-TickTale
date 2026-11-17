import { describe, expect, it } from 'vitest';
import { grandmother } from '../src/index.js';
import { townsfolkHarness } from './townsfolk-fixture.js';

const players = [
  { seat: 1 },
  { seat: 2, role: 'monk' as const },
  { seat: 3, team: 'minion' as const, role: 'poisoner' as const },
  { seat: 4 },
] as const;

describe('祖母', () => {
  it('首夜与后续夜都占 222，只声明首夜行动', () => {
    expect(grandmother.team).toBe('townsfolk');
    expect(grandmother.firstNightOrder).toBe(222);
    expect(grandmother.order).toBe(222);
    expect(grandmother.hooks.onFirstNight).toBeTypeOf('function');
    expect(grandmother.hooks.onNight).toBeUndefined();
  });

  it('首夜只从登记的善良玩家中选人，并得知其登记角色', async () => {
    const harness = townsfolkHarness({
      seat: 1, role: 'grandmother', players, playerAnswers: [2]
    });
    await grandmother.hooks.onFirstNight!(harness.ctx);
    const question = harness.decided[0];
    expect(question?.type).toBe('choosePlayer');
    if (question?.type === 'choosePlayer') {
      expect(question.candidates.map(player => player.seat)).toEqual([1, 2, 4]);
    }
    expect(harness.learned).toEqual([{
      type: 'playerRole', player: { seat: 2 }, role: 'monk'
    }]);
    expect(harness.ctx.state.grandmother).toEqual({ seat: 2 });
  });

  it('孙子被恶魔能力杀死时祖母跟随死亡并清掉记录', async () => {
    const harness = townsfolkHarness({
      seat: 1, role: 'grandmother', players, playerAnswers: [2]
    });
    await grandmother.hooks.onFirstNight!(harness.ctx);
    await grandmother.hooks.onOtherDeath!(harness.ctx, {
      player: { seat: 2, alive: false },
      tags: ['demon-ability'],
      sourceSeat: 3,
      phase: 'night',
    });
    expect(harness.kills).toEqual([{ seat: 1, alive: true }]);
    expect(harness.ctx.state.grandmother).toBeUndefined();
  });

  it('非恶魔来源或其他人死亡都不触发', async () => {
    const harness = townsfolkHarness({
      seat: 1, role: 'grandmother', players, playerAnswers: [2]
    });
    await grandmother.hooks.onFirstNight!(harness.ctx);
    await grandmother.hooks.onOtherDeath!(harness.ctx, {
      player: { seat: 2, alive: false },
      tags: ['execution'],
      sourceSeat: null,
      phase: 'day',
    });
    await grandmother.hooks.onOtherDeath!(harness.ctx, {
      player: { seat: 4, alive: false },
      tags: ['demon-ability'],
      sourceSeat: 3,
      phase: 'night',
    });
    expect(harness.kills).toEqual([]);
    expect(harness.ctx.state.grandmother).toEqual({ seat: 2 });
  });

  it('祖母在触发时醉酒或中毒则不跟随', async () => {
    const harness = townsfolkHarness({
      seat: 1, role: 'grandmother', players, poisoned: true
    });
    await harness.ctx.update(draft => {
      draft.state.grandmother = { seat: 2 };
    });
    await grandmother.hooks.onOtherDeath!(harness.ctx, {
      player: { seat: 2, alive: false },
      tags: ['demon-ability'],
      sourceSeat: 3,
      phase: 'night',
    });
    expect(harness.kills).toEqual([]);
  });

  it('首夜醉毒时可以从任意玩家中选人，但不建立孙子记录', async () => {
    const fake = {
      type: 'playerRole' as const, player: { seat: 3 }, role: 'monk' as const
    };
    const harness = townsfolkHarness({
      seat: 1,
      role: 'grandmother',
      players,
      poisoned: true,
      playerAnswers: [3],
      freeformAnswers: [fake],
    });
    await grandmother.hooks.onFirstNight!(harness.ctx);
    const question = harness.decided[0];
    expect(question?.type).toBe('choosePlayer');
    if (question?.type === 'choosePlayer') expect(question.candidates.map(player => player.seat)).toEqual([1, 2, 3, 4]);
    expect(harness.ctx.state.grandmother).toBeUndefined();
    expect(harness.learned).toEqual([fake]);
  });

  it('能力失效时清掉孙子记录', async () => {
    const harness = townsfolkHarness({
      seat: 1, role: 'grandmother', players, playerAnswers: [2]
    });
    await grandmother.hooks.onFirstNight!(harness.ctx);
    await grandmother.hooks.onAbilityLost!(harness.ctx, { reason: 'roleChange' });
    expect(harness.ctx.state.grandmother).toBeUndefined();
  });
});