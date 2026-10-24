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
  /** Regular-night slot. */
  order?: number;
  /** First-night slot. */
  firstNightOrder?: number;
}

function plug(id: string, spec: RoleSpec): CharacterPlugin {
  return {
    id,
    team: 'townsfolk',
    ...(spec.firstNightOrder !== undefined ? { firstNightOrder: spec.firstNightOrder } : {}),
    ...(spec.order !== undefined ? { order: spec.order } : {}),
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

/** Drains the schedule into `[seat, role, kind, order]` tuples. */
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

describe('insert', () => {
  it('appends an inserted action at the requested slot, owned by the inserting identity', () => {
    const { scheduler } = schedulerFor('night', 0, [p(1, 'a')], {
      a: { firstNightOrder: 20 },
    });
    scheduler.takeNext(); // cursor now at 20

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
    scheduler.takeNext(); // cursor at 20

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
    scheduler.takeNext(); // seat 1 acts; seat 2's 'b' entry still pending

    // Seat 2 becomes the imp before anyone suppresses: the entry now pending
    // is for a role nobody named when the night started — and the suppressor
    // still does not have to.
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
    expect(scheduler.takeNext()?.owner.seat).toBe(1); // seat 1 has acted

    scheduler.controlFor(2, 'b').suppress({ seat: 1, alive: true });
    // Nothing left to drop for seat 1 tonight — and nothing binds them: a
    // later role change re-inserts normally.
    setRole(game, 1, 'imp');
    scheduler.rescheduleAfterRoleChange(1);

    expect(drain(scheduler)).toEqual([
      [2, 'b', 'role', 40],
      [1, 'imp', 'role', 66],
    ]);
  });
});

describe('rescheduleAfterRoleChange', () => {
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
    scheduler.takeNext(); // 20, cursor at 20 — the victim's slot is still ahead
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
    setRole(game, 2, 'early'); // new slot 10 has already passed
    scheduler.rescheduleAfterRoleChange(2);

    expect(drain(scheduler)).toEqual([]);
  });

  it('treats the slot currently running as arrived: no re-insertion into it', () => {
    // Snake Charmer swap: the charmed demon acts again as demon (66), but the
    // demon-turned-Snake-Charmer does not act again in the slot (32) that is
    // currently running.
    const { game, scheduler } = schedulerFor('night', 0, [p(1, 'imp'), p(2, 'snake-charmer')], {
      imp: { firstNightOrder: 66 },
      'snake-charmer': { firstNightOrder: 32 },
    });

    expect(scheduler.takeNext()?.order).toBe(32); // the snake charmer acts
    setRole(game, 1, 'snake-charmer');
    setRole(game, 2, 'imp');
    scheduler.rescheduleAfterRoleChange(1);
    scheduler.rescheduleAfterRoleChange(2);

    // Seat 2 — the charmed player, now the demon — acts again at 66; the
    // ex-demon (seat 1, now snake charmer) does not re-act in slot 32.
    expect(drain(scheduler)).toEqual([[2, 'imp', 'role', 66]]);
  });

  it('does nothing for a slotless or unregistered new role', () => {
    const { game, scheduler } = schedulerFor('night', 0, [p(1, 'slotless')], {
      slotless: { firstNightOrder: 20 },
    });
    scheduler.takeNext(); // cursor at 20

    setRole(game, 1, 'no-slot-tonight');
    expect(() => scheduler.rescheduleAfterRoleChange(1)).not.toThrow();
    setRole(game, 1, 'unknown-role');
    expect(() => scheduler.rescheduleAfterRoleChange(1)).not.toThrow();

    expect(drain(scheduler)).toEqual([]);
  });
});
