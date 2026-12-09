import { describe, expect, it } from 'vitest';
import type { GameState } from '../src/domain/game-state.js';
import type { Player } from '../src/domain/player.js';
import type { Phase } from '../src/domain/phase.js';
import type { ScheduledAction } from '../src/night/night-schedule.js';
import { NightScheduleError, createNightScheduler } from '../src/night/night-scheduler.js';
import type { NightScheduler } from '../src/night/night-scheduler.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';

interface RoleSpec {
  /** 常规夜晚的时段。 */
  order?: number;
  /** 首夜的时段。 */
  firstNightOrder?: number;
  /** "即使你已死亡"的夜晚行动资格。 */
  actsWhileDead?: boolean;
}

function plug(id: string, spec: RoleSpec): CharacterPlugin {
  return {
    id,
    team: 'townsfolk',
    ...(spec.firstNightOrder !== undefined ? { firstNightOrder: spec.firstNightOrder } : {}),
    ...(spec.order !== undefined ? { order: spec.order } : {}),
    ...(spec.actsWhileDead !== undefined ? { actsWhileDead: spec.actsWhileDead } : {}),
    hooks: {
      ...(spec.firstNightOrder !== undefined ? { onFirstNight: async () => {} } : {}),
      ...(spec.order !== undefined ? { onNight: async () => {} } : {}),
    },
  };
}

function plugs(specs: Record<string, RoleSpec>): CharacterPlugin[] {
  return Object.entries(specs).map(([id, spec]) => plug(id, spec));
}

function p(seat: number, role: string, alive = true): Player {
  return testPlayer(seat, { role, ...(alive ? {} : { alive: false }) });
}

it('keeps system entries when the queue anchor dies, changes role or has its own wake suppressed', async () => {
  const {game, scheduler} = schedulerFor('night', 0, [p(1,'a')], {a:{firstNightOrder:10},b:{}});
  let completed = false;
  scheduler.insertSystem('test-system', {key:'recognition',actorSeat:1,order:14,run:async()=>{}}, async()=>{completed=true;});
  game.players[0]!.alive = false;
  game.players[0]!.role = 'b';
  scheduler.rescheduleAfterRoleChange(1);
  scheduler.controlFor(1,'b').suppress({seat:1,alive:false});
  const entry = scheduler.takeNext();
  expect(entry?.kind).toBe('system');
  await entry?.runSystem?.(entry.id!);
  expect(completed).toBe(true);
  expect(scheduler.takeNext()).toBeUndefined();
});

function schedulerFor(
  phase: Phase,
  dayNumber: number,
  players: Player[],
  roles: Record<string, RoleSpec>,
): { game: GameState; scheduler: NightScheduler } {
  const game = testState(phase, dayNumber, players);
  return { game, scheduler: createNightScheduler(game, makeRegistry(plugs(roles))) };
}

function setRole(game: GameState, seat: number, role: string): void {
  const player = game.players.find((candidate) => candidate.seat === seat);
  if (!player) throw new Error(`no seat ${seat} in fixture`);
  player.role = role;
}

const noOp = async (): Promise<void> => {};

/** 把调度表跑空，收成 `[座位, 角色, kind, order]` 这样的元组。 */
function drain(scheduler: NightScheduler): Array<[number, string, ScheduledAction['kind'], number]> {
  const drained: Array<[number, string, ScheduledAction['kind'], number]> = [];
  for (let entry = scheduler.takeNext(); entry; entry = scheduler.takeNext()) {
    drained.push([entry.owner.seat, entry.role, entry.kind, entry.order]);
  }
  return drained;
}

describe('base table', () => {
  it('first night: orders by firstNightOrder, skipping dead, slotless and unregistered roles', () => {
    const { scheduler } = schedulerFor('night', 0, [
      p(1, 'late'),
      p(2, 'deceased', false),
      p(3, 'early'),
      p(4, 'night-only'),
      p(5, 'unregistered'),
    ], {
      late: { firstNightOrder: 30 },
      deceased: { firstNightOrder: 10 },
      early: { firstNightOrder: 20 },
      'night-only': { order: 25 },
    });

    expect(drain(scheduler)).toEqual([
      [3, 'early', 'role', 20],
      [1, 'late', 'role', 30],
    ]);
  });

  it('keeps a dead player whose role declares actsWhileDead', () => {
    const { scheduler } = schedulerFor(
      'night',
      0,
      [p(1, 'undying', false), p(2, 'deceased', false), p(3, 'living')],
      {
        undying: { firstNightOrder: 10, actsWhileDead: true },
        deceased: { firstNightOrder: 20 },
        living: { firstNightOrder: 30 },
      },
    );

    expect(drain(scheduler)).toEqual([
      [1, 'undying', 'role', 10],
      [3, 'living', 'role', 30],
    ]);
  });

  it('other nights: reads the regular order column instead', () => {
    const { scheduler } = schedulerFor('night', 1, [
      p(1, 'late'),
      p(2, 'early'),
      p(3, 'first-night-only'),
    ], {
      late: { firstNightOrder: 5, order: 60 },
      early: { firstNightOrder: 50, order: 10 },
      'first-night-only': { firstNightOrder: 30 },
    });

    expect(drain(scheduler)).toEqual([
      [2, 'early', 'role', 10],
      [1, 'late', 'role', 60],
    ]);
  });

  it('runs same-slot entries in seat order', () => {
    const { scheduler } = schedulerFor(
      'night',
      0,
      [p(1, 'shared'), p(3, 'shared')],
      { shared: { firstNightOrder: 20 } },
    );

    expect(drain(scheduler).map(([seat]) => seat)).toEqual([1, 3]);
  });
});

describe('death before the slot', () => {
  it('skips a dead owner’s entry and advances the cursor', () => {
    const { game, scheduler } = schedulerFor('night', 0, [p(1, 'early'), p(2, 'late')], {
      early: { firstNightOrder: 10 },
      late: { firstNightOrder: 40 },
    });

    expect(scheduler.takeNext()?.owner.seat).toBe(1);
    game.players[1]!.alive = false;

    expect(scheduler.takeNext()).toBeUndefined();
    // 被跳过的时段也算过去了：不能再往那里插东西。
    expect(() => scheduler.controlFor(1, 'early').insert(noOp, { order: 30 })).toThrow(
      NightScheduleError,
    );
  });

  it('keeps the entry when the role declares actsWhileDead', () => {
    const { game, scheduler } = schedulerFor('night', 0, [p(1, 'early'), p(2, 'undying')], {
      early: { firstNightOrder: 10 },
      undying: { firstNightOrder: 40, actsWhileDead: true },
    });

    expect(scheduler.takeNext()?.owner.seat).toBe(1);
    game.players[1]!.alive = false;

    expect(scheduler.takeNext()?.owner.seat).toBe(2);
  });

  it('skips an inserted action whose owner died before its slot', () => {
    const { game, scheduler } = schedulerFor('night', 0, [p(1, 'a'), p(2, 'b')], {
      a: { firstNightOrder: 20 },
      b: { firstNightOrder: 40 },
    });
    scheduler.controlFor(1, 'a').insert(noOp, { order: 50 });
    game.players[0]!.alive = false;

    expect(drain(scheduler)).toEqual([[2, 'b', 'role', 40]]);
  });
});

describe('insert', () => {
  it('appends an inserted action at the requested slot, owned by the inserting identity', () => {
    const { scheduler } = schedulerFor('night', 0, [p(1, 'a')], {
      a: { firstNightOrder: 20 },
    });
    scheduler.takeNext(); // 指针现在停在 20

    scheduler.controlFor(1, 'a').insert(noOp, { order: 35 });

    expect(scheduler.pending()).toEqual([
      { kind: 'inserted', order: 35, owner: { seat: 1, alive: true }, role: 'a', run: noOp },
    ]);
  });

  it('keeps same-slot entries in insertion order, base entries first', () => {
    const { scheduler } = schedulerFor('night', 0, [p(1, 'a'), p(2, 'b')], {
      a: { firstNightOrder: 20 },
      b: { firstNightOrder: 20 },
    });

    scheduler.controlFor(2, 'b').insert(noOp, { order: 20 });

    expect(drain(scheduler)).toEqual([
      [1, 'a', 'role', 20],
      [2, 'b', 'role', 20],
      [2, 'b', 'inserted', 20],
    ]);
  });

  it('rejects a slot that has already passed but allows the slot currently running', () => {
    const { scheduler } = schedulerFor('night', 0, [p(1, 'a'), p(2, 'b')], {
      a: { firstNightOrder: 20 },
      b: { firstNightOrder: 20 },
    });
    const control = scheduler.controlFor(1, 'a');
    scheduler.takeNext(); // 指针停在 20

    expect(() => control.insert(noOp, { order: 19 })).toThrow(NightScheduleError);
    expect(() => control.insert(noOp, { order: 20 })).not.toThrow();
  });

  it('rejects a non-finite order and a non-function action', () => {
    const { scheduler } = schedulerFor('night', 0, [p(1, 'a')], { a: { firstNightOrder: 20 } });
    const control = scheduler.controlFor(1, 'a');

    expect(() => control.insert(noOp, { order: Number.NaN })).toThrow(NightScheduleError);
    expect(() =>
      control.insert(undefined as unknown as typeof noOp, { order: 40 }),
    ).toThrow(NightScheduleError);
  });

  it('after close, insert throws and suppress turns into a no-op', () => {
    const { scheduler } = schedulerFor('night', 0, [p(1, 'a'), p(2, 'b')], {
      a: { firstNightOrder: 20 },
      b: { firstNightOrder: 20 },
    });
    scheduler.close();
    expect(scheduler.closed).toBe(true);

    expect(() => scheduler.controlFor(1, 'a').insert(noOp, { order: 40 })).toThrow(
      NightScheduleError,
    );
    expect(() =>
      scheduler.controlFor(1, 'a').suppress({ seat: 2, alive: true }),
    ).not.toThrow();
  });
});

describe('suppress', () => {
  it('drops the target’s pending role entry but keeps their inserted actions', () => {
    const { scheduler } = schedulerFor('night', 0, [p(1, 'a'), p(2, 'b')], {
      a: { firstNightOrder: 20 },
      b: { firstNightOrder: 40 },
    });

    scheduler.controlFor(2, 'b').insert(noOp, { order: 50 });
    scheduler.controlFor(1, 'a').suppress({ seat: 2, alive: true });

    expect(drain(scheduler)).toEqual([
      [1, 'a', 'role', 20],
      [2, 'b', 'inserted', 50],
    ]);
  });

  it('drops the pending entry whichever role it currently holds', () => {
    const { game, scheduler } = schedulerFor('night', 0, [p(1, 'a'), p(2, 'b')], {
      a: { firstNightOrder: 20 },
      b: { firstNightOrder: 40 },
      imp: { firstNightOrder: 66 },
    });
    scheduler.takeNext(); // 座位 1 先动；座位 2 的 'b' 那条还排着

    // 还没人动手之前，座位 2 先变成了小恶魔：现在待跑的这条，属于一个
    // 今晚开局时谁也没提过的角色 —— 而压动作的人照样不用管它是谁。
    setRole(game, 2, 'imp');
    scheduler.rescheduleAfterRoleChange(2);
    scheduler.controlFor(1, 'a').suppress({ seat: 2, alive: true });

    expect(drain(scheduler)).toEqual([]);
  });

  it('does not block a later role-change re-insertion', () => {
    const { game, scheduler } = schedulerFor('night', 0, [p(1, 'a'), p(2, 'b')], {
      a: { firstNightOrder: 20 },
      b: { firstNightOrder: 40 },
      imp: { firstNightOrder: 66 },
    });
    scheduler.controlFor(1, 'a').suppress({ seat: 2, alive: true });

    setRole(game, 2, 'imp');
    scheduler.rescheduleAfterRoleChange(2);

    expect(drain(scheduler)).toEqual([
      [1, 'a', 'role', 20],
      [2, 'imp', 'role', 66],
    ]);
  });

  it('is a pure no-op on a player whose action already ran, binding nothing', () => {
    const { game, scheduler } = schedulerFor('night', 0, [p(1, 'a'), p(2, 'b')], {
      a: { firstNightOrder: 20 },
      b: { firstNightOrder: 40 },
      imp: { firstNightOrder: 66 },
    });
    expect(scheduler.takeNext()?.owner.seat).toBe(1); // 座位 1 已经动过了

    scheduler.controlFor(2, 'b').suppress({ seat: 1, alive: true });
    // 座位 1 今晚已经没东西可删了 —— 也没留下什么绑定：之后换角色，
    // 照样能正常排进去。
    setRole(game, 1, 'imp');
    scheduler.rescheduleAfterRoleChange(1);

    expect(drain(scheduler)).toEqual([
      [2, 'b', 'role', 40],
      [1, 'imp', 'role', 66],
    ]);
  });
});

describe('rescheduleAfterRoleChange', () => {
  it('drops the changed seat’s pending inserted actions and keeps other seats’', () => {
    const { game, scheduler } = schedulerFor(
      'night',
      0,
      [p(1, 'early'), p(2, 'late')],
      {
        early: { firstNightOrder: 10 },
        late: { firstNightOrder: 50 },
        'past-slot': { firstNightOrder: 5 },
      },
    );

    scheduler.controlFor(2, 'late').insert(noOp, { order: 60 });
    scheduler.controlFor(1, 'early').insert(noOp, { order: 70 });
    scheduler.takeNext(); // 10，指针停在 10

    setRole(game, 2, 'past-slot'); // 新角色的时段已经过去，不会再补
    scheduler.rescheduleAfterRoleChange(2);

    // 座位 2 的插入条目随旧角色作废；座位 1 的插入条目不受影响。
    expect(drain(scheduler)).toEqual([[1, 'early', 'inserted', 70]]);
  });

  it('re-inserts the new role at its future slot and drops the stale pending entry', () => {
    const { game, scheduler } = schedulerFor(
      'night',
      0,
      [p(1, 'early'), p(2, 'pit-hag'), p(3, 'victim')],
      {
        early: { firstNightOrder: 10 },
        'pit-hag': { firstNightOrder: 20 },
        victim: { firstNightOrder: 50 },
        imp: { firstNightOrder: 66 },
      },
    );

    scheduler.takeNext(); // 10
    scheduler.takeNext(); // 20，指针停在 20 —— 受害者的时段还在后面
    setRole(game, 3, 'imp');
    scheduler.rescheduleAfterRoleChange(3);

    expect(drain(scheduler)).toEqual([[3, 'imp', 'role', 66]]);
  });

  it('skips re-insertion when the new slot has already passed, dropping the stale entry', () => {
    const { game, scheduler } = schedulerFor('night', 0, [p(1, 'early'), p(2, 'victim')], {
      early: { firstNightOrder: 10 },
      victim: { firstNightOrder: 50 },
    });

    scheduler.takeNext(); // 10
    setRole(game, 2, 'early'); // 新时段 10 已经过了
    scheduler.rescheduleAfterRoleChange(2);

    expect(drain(scheduler)).toEqual([]);
  });

  it('treats the slot currently running as arrived: no re-insertion into it', () => {
    // 蛇妖互换：被魅惑的恶魔会以恶魔身份（66）再动一次；
    // 但变成蛇妖的原恶魔，不会在当前正在跑的时段（32）再动。
    const { game, scheduler } = schedulerFor('night', 0, [p(1, 'imp'), p(2, 'snake-charmer')], {
      imp: { firstNightOrder: 66 },
      'snake-charmer': { firstNightOrder: 32 },
    });

    expect(scheduler.takeNext()?.order).toBe(32); // 蛇妖动手
    setRole(game, 1, 'snake-charmer');
    setRole(game, 2, 'imp');
    scheduler.rescheduleAfterRoleChange(1);
    scheduler.rescheduleAfterRoleChange(2);

    // 座位 2 —— 被魅惑的人，现在是恶魔 —— 在 66 再动一次；
    // 原恶魔（座位 1，现在是蛇妖）不会在时段 32 再动。
    expect(drain(scheduler)).toEqual([[2, 'imp', 'role', 66]]);
  });

  it('does nothing for a slotless or unregistered new role', () => {
    const { game, scheduler } = schedulerFor('night', 0, [p(1, 'slotless')], {
      slotless: { firstNightOrder: 20 },
    });
    scheduler.takeNext(); // 指针停在 20

    setRole(game, 1, 'no-slot-tonight');
    expect(() => scheduler.rescheduleAfterRoleChange(1)).not.toThrow();
    setRole(game, 1, 'unknown-role');
    expect(() => scheduler.rescheduleAfterRoleChange(1)).not.toThrow();

    expect(drain(scheduler)).toEqual([]);
  });

  it('does not schedule a dead player into a new role', () => {
    const { game, scheduler } = schedulerFor('night', 0, [p(1, 'early'), p(2, 'victim', false)], {
      early: { firstNightOrder: 10 },
      victim: { firstNightOrder: 50 },
      imp: { firstNightOrder: 66 },
    });

    scheduler.takeNext(); // 指针停在 10
    setRole(game, 2, 'imp');
    scheduler.rescheduleAfterRoleChange(2);

    expect(drain(scheduler)).toEqual([]);
  });

  it('schedules a dead player into a new role that declares actsWhileDead', () => {
    const { game, scheduler } = schedulerFor('night', 0, [p(1, 'early'), p(2, 'victim', false)], {
      early: { firstNightOrder: 10 },
      victim: { firstNightOrder: 50 },
      revenant: { firstNightOrder: 70, actsWhileDead: true },
    });

    scheduler.takeNext(); // 指针停在 10
    setRole(game, 2, 'revenant');
    scheduler.rescheduleAfterRoleChange(2);

    expect(drain(scheduler)).toEqual([[2, 'revenant', 'role', 70]]);
  });
});

describe('awaken', () => {
  it('retains distinct setup steps at the same slot while deduplicating repeated awaken calls', () => {
    const game = testState('night', 0, [p(1, 'imp', false)]);
    const scheduler = createNightScheduler(game, makeRegistry([{ id: 'imp', team: 'demon', hooks: {} }]));
    game.players[0]!.alive = true;
    const plans = (['minionRecognition', 'demonRecognition', 'demonBluffs'] as const).map(kind => ({
      order: 14, action: noOp, setup: { kind, recipientSeats: [1] },
    }));
    const control = scheduler.controlFor(1, 'imp');
    control.awaken({ seat: 1, alive: true }, { plans });
    control.awaken({ seat: 1, alive: true }, { plans });
    expect(scheduler.pending().map(action => action.setup?.kind)).toEqual(['minionRecognition', 'demonRecognition', 'demonBluffs']);
  });

  it('adds a revived player’s role action at a slot that is still ahead', () => {
    const { game, scheduler } = schedulerFor('night', 1, [p(1, 'a'), p(2, 'b', false)], {
      a: { order: 10 },
      b: { order: 40 },
    });

    expect(scheduler.takeNext()?.owner.seat).toBe(1); // 指针停在 10
    game.players[1]!.alive = true;
    scheduler.controlFor(1, 'a').awaken({ seat: 2, alive: true });

    expect(drain(scheduler)).toEqual([[2, 'b', 'role', 40]]);
  });

  it('skips a revived player whose slot has already passed', () => {
    const { game, scheduler } = schedulerFor('night', 1, [p(1, 'late'), p(2, 'early', false)], {
      late: { order: 50 },
      early: { order: 40 },
    });

    expect(scheduler.takeNext()?.owner.seat).toBe(1); // 指针停在 50
    game.players[1]!.alive = true;
    scheduler.controlFor(1, 'late').awaken({ seat: 2, alive: true });

    expect(drain(scheduler)).toEqual([]);
  });

  it('does nothing while the target is still dead', () => {
    const { scheduler } = schedulerFor('night', 1, [p(1, 'a'), p(2, 'b', false)], {
      a: { order: 10 },
      b: { order: 40 },
    });

    scheduler.takeNext();
    scheduler.controlFor(1, 'a').awaken({ seat: 2, alive: true });

    expect(drain(scheduler)).toEqual([]);
  });

  it('does not duplicate a role entry that is already pending', () => {
    const { scheduler } = schedulerFor('night', 1, [p(1, 'a'), p(2, 'b')], {
      a: { order: 10 },
      b: { order: 40 },
    });

    scheduler.controlFor(1, 'a').awaken({ seat: 2, alive: true });

    expect(drain(scheduler)).toEqual([
      [1, 'a', 'role', 10],
      [2, 'b', 'role', 40],
    ]);
  });

  it('does nothing after the night is closed', () => {
    const { game, scheduler } = schedulerFor('night', 1, [p(2, 'b', false)], {
      b: { order: 40 },
    });

    scheduler.close();
    game.players[0]!.alive = true;
    scheduler.controlFor(2, 'b').awaken({ seat: 2, alive: true });

    expect(drain(scheduler)).toEqual([]);
  });
});
