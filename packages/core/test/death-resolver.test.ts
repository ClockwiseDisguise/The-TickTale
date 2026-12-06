import { trustedContextFields } from './trusted-context-fields.js';
import { describe, expect, it } from 'vitest';
import { createDeathResolver, DeathPipelineError } from '../src/death/death-resolver.js';
import type { DeathResolver } from '../src/death/death-resolver.js';
import type { AbilityRef, DeathIntent, DeathTag } from '../src/death/death-intent.js';
import type { DeathOutcome } from '../src/death/death-outcome.js';
import type { GameState } from '../src/domain/game-state.js';
import type { Player } from '../src/domain/player.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { CharacterHooks, DeathEvent } from '../src/plugin/hooks.js';
import type { ChooseContext, PluginContext } from '../src/plugin/plugin-context.js';
import type { PlayerRef } from '../src/domain/player-ref.js';
import type { RandomSource } from '../src/ports/random-source.js';
import type { Storyteller } from '../src/ports/storyteller.js';
import type { NightControl } from '../src/night/night-control.js';
import { createRevivalActions } from '../src/revival/revival-actions.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';

/**
 * Fixtures for the death resolver tests. The context builder produces a
 * minimal `PluginContext` whose `kill` maps onto the resolver — the same
 * wiring the engine will assemble (host-side ability tags belong to the
 * context layer and are not exercised here).
 */

function plugin(id: string, hooks: Partial<CharacterHooks> = {}): CharacterPlugin {
  return { id, team: 'townsfolk', hooks: hooks as CharacterHooks };
}

const ref = (seat: number, alive = true): PlayerRef => ({ seat, alive });

function intent(
  target: number,
  tags: readonly DeathTag[] = [],
  sourceSeat: number | null = null,
): DeathIntent {
  return { target: ref(target), source: 'test' as AbilityRef, sourceSeat, tags };
}

interface DeathHarness {
  readonly state: GameState;
  readonly resolver: DeathResolver;
  /** Seats whose context the builder produced, in build order. */
  readonly built: number[];
}

function deathHarness(state: GameState, plugins: readonly CharacterPlugin[]): DeathHarness {
  const registry = makeRegistry(plugins);
  const built: number[] = [];
  let resolver!: DeathResolver;

  const buildContext = (player: Player): PluginContext => {
    built.push(player.seat);
    const context: PluginContext = {
      ...trustedContextFields(state, player, {}, registry),
      storyteller: {} as Storyteller,
      random: {} as RandomSource,
      choose: {} as ChooseContext,
      night: {} as NightControl,
      setup: { choices: {}, initialOutsiderCount: 0 },
      kill: async (target, options) =>
        resolver.submit({
          target,
          source: 'test' as AbilityRef,
          sourceSeat: options?.sourceSeat ?? player.seat,
          tags: options?.tags ?? [],
        }),
      revive: createRevivalActions(state).revive,
      changeRole: async () => {},
    };
    return context;
  };

  resolver = createDeathResolver(state, { registry, buildContext });
  return { state, resolver, built };
}

describe('death resolver', () => {
  it('applies an unopposed death to the authoritative record', async () => {
    const state = testState('night', 0, [testPlayer(1, { role: 'imp', alignment: 'evil' })]);
    const { resolver } = deathHarness(state, []);

    const outcome: DeathOutcome = await resolver.submit(intent(1, ['demon-ability']));

    expect(outcome).toEqual({
      actuallyDied: [{ seat: 1, alive: false }],
      preventedBy: [],
      chainTriggered: [],
    });
    expect(state.players[0]!.alive).toBe(false);
    // 一次死亡获得一张一次性死人票（Architecture.md §5）。
    expect(state.players[0]!.votes).toBe(1);
    // Logging.md §2.3：落实死亡即追加一条说书人条目（带机制 tags）。
    expect(state.journal.entries).toMatchObject([{seq:1,day:0,phase:'night',audience:{kind:'truth'},event:{type:'life.changed',seat:1,alive:false}},{seq:2,audience:{kind:'truth'},event:{type:'death.resolved',seat:1,outcome:'killed',tags:['demon-ability'],sourceSeat:null}}]);
  });

  it('lets the target’s own passive block the death', async () => {
    const soldier = plugin('soldier', {
      passive: {
        deathImmunity: (_ctx, subject) =>
          subject.target.seat === _ctx.self.seat && subject.tags.includes('demon-ability'),
      },
    });
    const state = testState('night', 0, [testPlayer(1, { role: 'soldier' })]);
    const { resolver } = deathHarness(state, [soldier]);

    const blocked = await resolver.submit(intent(1, ['demon-ability']));
    expect(blocked).toEqual({
      actuallyDied: [],
      preventedBy: [{ player: { seat: 1, alive: true }, plugin: 'soldier' }],
      chainTriggered: [],
    });
    expect(state.players[0]!.alive).toBe(true);

    const unopposed = await resolver.submit(intent(1));
    expect(unopposed.actuallyDied).toEqual([{ seat: 1, alive: false }]);
    expect(state.players[0]!.alive).toBe(false);
  });

  it('lets a third party prevent a death aimed at someone else', async () => {
    const teaLady = plugin('tea-lady', {
      passive: {
        deathImmunity: (ctx, subject) => {
          if (subject.target.seat !== 2) return false;
          // The hook runs on its owner's context, not the target's.
          expect(ctx.self.seat).toBe(3);
          expect(ctx.self.role).toBe('tea-lady');
          return true;
        },
      },
    });
    const state = testState('night', 0, [
      testPlayer(2),
      testPlayer(3, { role: 'tea-lady' }),
      testPlayer(4),
    ]);
    const { resolver } = deathHarness(state, [teaLady]);

    const blocked = await resolver.submit(intent(2));
    expect(blocked.actuallyDied).toEqual([]);
    expect(blocked.preventedBy).toEqual([{ player: { seat: 3, alive: true }, plugin: 'tea-lady' }]);
    expect(state.players[0]!.alive).toBe(true);

    // Someone outside the protection dies normally.
    const elsewhere = await resolver.submit(intent(4));
    expect(elsewhere.actuallyDied).toEqual([{ seat: 4, alive: false }]);
    expect(elsewhere.preventedBy).toEqual([]);
  });

  it('consults immunities on piercing intents but voids their verdict', async () => {
    let consulted = 0;
    const soldier = plugin('soldier', {
      passive: {
        deathImmunity: (_ctx, subject) => {
          consulted += 1;
          return subject.tags.includes('demon-ability');
        },
      },
    });
    const state = testState('night', 0, [testPlayer(1, { role: 'soldier' })]);
    const { resolver, built } = deathHarness(state, [soldier]);

    const outcome = await resolver.submit(intent(1, ['demon-ability', 'pierce']));

    // The consultation is indistinguishable from an honored immunity — only
    // the verdict differs, so players cannot tell a pierce apart.
    expect(consulted).toBe(1);
    expect(built).toEqual([1]);
    expect(outcome).toEqual({
      actuallyDied: [{ seat: 1, alive: false }],
      preventedBy: [],
      chainTriggered: [],
    });
    expect(state.players[0]!.alive).toBe(false);
  });

  it('runs the deceased’s onDeath first, then others’ onOtherDeath in seat order', async () => {
    const calls: string[] = [];
    const events: DeathEvent[] = [];
    const ravenkeeper = plugin('ravenkeeper', {
      onDeath: async (_ctx, event) => {
        calls.push('ravenkeeper:onDeath');
        events.push(event);
      },
    });
    const b = plugin('b', {
      onOtherDeath: async (_ctx, event) => {
        calls.push(`b:other:${event.player.seat}`);
        events.push(event);
      },
    });
    const c = plugin('c', {
      onOtherDeath: async (_ctx, event) => {
        calls.push(`c:other:${event.player.seat}`);
        events.push(event);
      },
    });

    const state = testState('night', 0, [
      testPlayer(1, { role: 'ravenkeeper' }),
      testPlayer(2, { role: 'b' }),
      testPlayer(3, { role: 'c' }),
    ]);
    const { resolver } = deathHarness(state, [ravenkeeper, b, c]);

    await resolver.submit(intent(1, ['demon-ability'], 2));

    expect(calls).toEqual(['ravenkeeper:onDeath', 'b:other:1', 'c:other:1']);
    // The source seat reaches the deceased's onDeath and every living
    // onOtherDeath listener alike.
    expect(events).toEqual([
      { deceasedIdentity:{role:'ravenkeeper',team:'townsfolk'}, player: { seat: 1, alive: false }, tags: ['demon-ability'], sourceSeat: 2, phase: 'night' },
      { deceasedIdentity:{role:'ravenkeeper',team:'townsfolk'}, player: { seat: 1, alive: false }, tags: ['demon-ability'], sourceSeat: 2, phase: 'night' },
      { deceasedIdentity:{role:'ravenkeeper',team:'townsfolk'}, player: { seat: 1, alive: false }, tags: ['demon-ability'], sourceSeat: 2, phase: 'night' },
    ]);
  });

  it('reports whether the death happened at night or during the day', async () => {
    const phases: string[] = [];
    const listener = plugin('listener', {
      onDeath: async (_ctx, event) => {
        phases.push(event.phase);
      },
    });

    const dayState = testState('day', 1, [testPlayer(1, { role: 'listener' })]);
    await deathHarness(dayState, [listener]).resolver.submit(intent(1, ['execution']));

    const nightState = testState('night', 1, [testPlayer(1, { role: 'listener' })]);
    await deathHarness(nightState, [listener]).resolver.submit(intent(1, ['demon-ability'], 2));

    expect(phases).toEqual(['day', 'night']);
  });

  it('runs the deceased’s onAbilityLost after onDeath, then other listeners', async () => {
    const calls: string[] = [];
    let seenAlive: boolean | undefined;
    const dying = plugin('dying', {
      onDeath: async () => {
        calls.push('dying:onDeath');
      },
      onAbilityLost: async (ctx, event) => {
        calls.push(`dying:lost:${event.reason}`);
        seenAlive = ctx.self.alive;
      },
    });
    const other = plugin('other', {
      onAbilityLost: async () => {
        calls.push('other:lost');
      },
      onOtherDeath: async (_ctx, event) => {
        calls.push(`other:death:${event.player.seat}`);
      },
    });

    const state = testState('night', 0, [
      testPlayer(1, { role: 'dying' }),
      testPlayer(2, { role: 'other' }),
    ]);
    const { resolver } = deathHarness(state, [dying, other]);

    await resolver.submit(intent(1));

    // 能力失效通知属于死者自己：排在死亡时能力之后、别人的响应之前。
    expect(calls).toEqual(['dying:onDeath', 'dying:lost:death', 'other:death:1']);
    // 上下文读的是落实死亡后的记录。
    expect(seenAlive).toBe(false);
  });

  it('calls onAbilityLost on death even when the role has no onDeath hook', async () => {
    const calls: string[] = [];
    const cleaner = plugin('cleaner', {
      onAbilityLost: async (_ctx, event) => {
        calls.push(event.reason);
      },
    });
    const state = testState('night', 0, [testPlayer(1, { role: 'cleaner' })]);
    const { resolver } = deathHarness(state, [cleaner]);

    await resolver.submit(intent(1));

    expect(calls).toEqual(['death']);
  });

  it('does not notify players who were already dead', async () => {
    const calls: string[] = [];
    const ghost = plugin('ghost', {
      onOtherDeath: async (_ctx, event) => {
        calls.push(`ghost:other:${event.player.seat}`);
      },
    });
    const state = testState('night', 0, [
      testPlayer(1, { role: 'ghost', alive: false }),
      testPlayer(2),
    ]);
    const { resolver } = deathHarness(state, [ghost]);

    await resolver.submit(intent(2));

    expect(calls).toEqual([]);
  });

  it('resolves a chain death submitted by an onOtherDeath hook (grandmother follows)', async () => {
    const calls: string[] = [];
    let killOutcome: DeathOutcome | undefined;
    const grandmother = plugin('grandmother', {
      // The listener reacts to the grandchild's death, and the same plugin's
      // onDeath fires for the following death it submits.
      onOtherDeath: async (ctx, event) => {
        if (event.player.seat !== 1) return;
        calls.push('grandmother:other:1');
        killOutcome = await ctx.kill(ref(ctx.self.seat));
        calls.push('grandmother:after-kill');
      },
      onDeath: async (_ctx, event) => {
        calls.push(`own:${event.player.seat}:${event.player.alive}`);
      },
    });

    const state = testState('night', 0, [
      testPlayer(1, { role: 'grandchild' }),
      testPlayer(2, { role: 'grandmother' }),
    ]);
    const { resolver } = deathHarness(state, [grandmother]);

    const outcome = await resolver.submit(intent(1, ['demon-ability']));

    // The nested resolution completes before `kill` returns: the grandmother
    // has already learned of her own death by then.
    expect(calls).toEqual(['grandmother:other:1', 'own:2:false', 'grandmother:after-kill']);
    expect(killOutcome).toEqual({
      actuallyDied: [{ seat: 2, alive: false }],
      preventedBy: [],
      chainTriggered: [],
    });
    expect(outcome).toEqual({
      actuallyDied: [{ seat: 1, alive: false }, { seat: 2, alive: false }],
      preventedBy: [],
      chainTriggered: [
        { target: { seat: 2, alive: true }, source: 'test', sourceSeat: 2, tags: [] },
      ],
    });
    expect(state.players[0]!.alive).toBe(false);
    expect(state.players[1]!.alive).toBe(false);
  });

  it('aggregates transitive chains chronologically, listing only direct children', async () => {
    const calls: string[] = [];
    let innerOutcome: DeathOutcome | undefined;
    const a = plugin('a', {
      onOtherDeath: async (ctx, event) => {
        if (event.player.seat !== 1) return;
        calls.push('a:other:1');
        innerOutcome = await ctx.kill(ref(3), { tags: ['demon-ability'] });
      },
    });
    const c = plugin('c', {
      onDeath: async (ctx, event) => {
        calls.push(`c:onDeath:${event.player.seat}`);
        if (event.player.seat === 3) {
          await ctx.kill(ref(4));
        }
      },
    });

    const state = testState('night', 0, [
      testPlayer(1),
      testPlayer(2, { role: 'a' }),
      testPlayer(3, { role: 'c' }),
      testPlayer(4),
    ]);
    const { resolver } = deathHarness(state, [a, c]);

    const outcome = await resolver.submit(intent(1));

    expect(calls).toEqual(['a:other:1', 'c:onDeath:3']);
    // The grandchild's outcome lists its own chain; the root lists only the
    // child it directly triggered.
    expect(innerOutcome).toEqual({
      actuallyDied: [{ seat: 3, alive: false }, { seat: 4, alive: false }],
      preventedBy: [],
      chainTriggered: [
        { target: { seat: 4, alive: true }, source: 'test', sourceSeat: 3, tags: [] },
      ],
    });
    expect(outcome.actuallyDied).toEqual([
      { seat: 1, alive: false },
      { seat: 3, alive: false },
      { seat: 4, alive: false },
    ]);
    expect(outcome.chainTriggered).toEqual([
      { target: { seat: 3, alive: true }, source: 'test', sourceSeat: 2, tags: ['demon-ability'] },
    ]);
  });

  it('supports the mayor redirect: the dying player replaces the death and keeps the original source', async () => {
    const calls: string[] = [];
    const events: DeathEvent[] = [];
    const mayor = plugin('mayor', {
      onWillDeath: async (ctx, cause) => {
        calls.push('mayor:redirect');
        // 代死仍归因于原来的恶魔：来源与 demon-ability 一起显式带过去。
        await ctx.kill(ref(2), {
          tags: cause.tags,
          sourceSeat: cause.sourceSeat ?? undefined,
        });
        return true;
      },
    });
    const victim = plugin('victim', {
      onDeath: async (_ctx, event) => {
        calls.push(`victim:onDeath:${event.player.seat}`);
        events.push(event);
      },
    });
    const state = testState('night', 0, [
      testPlayer(1, { role: 'mayor' }),
      testPlayer(2, { role: 'victim' }),
      testPlayer(3, { role: 'imp', alignment: 'evil' }),
    ]);
    const { resolver } = deathHarness(state, [mayor, victim]);

    const outcome = await resolver.submit(intent(1, ['demon-ability'], 3));

    expect(calls).toEqual(['mayor:redirect', 'victim:onDeath:2']);
    expect(events).toEqual([
      { deceasedIdentity:{role:'victim',team:'townsfolk'}, player: { seat: 2, alive: false }, tags: ['demon-ability'], sourceSeat: 3, phase: 'night' },
    ]);
    expect(outcome).toEqual({
      actuallyDied: [{ seat: 2, alive: false }],
      preventedBy: [{ player: { seat: 1, alive: true }, plugin: 'mayor' }],
      chainTriggered: [
        {
          target: { seat: 2, alive: true },
          source: 'test',
          sourceSeat: 3,
          tags: ['demon-ability'],
        },
      ],
    });
    expect(state.players[0]!.alive).toBe(true);
    expect(state.players[1]!.alive).toBe(false);
  });

  it('never asks the will-death hook when a protection already saved the target', async () => {
    const calls: string[] = [];
    const monk = plugin('monk', {
      passive: {
        deathImmunity: (_ctx, cause) => cause.target.seat === 1,
      },
    });
    const target = plugin('target', {
      onWillDeath: async () => {
        calls.push('target:onWillDeath');
        return true;
      },
    });
    const state = testState('night', 0, [
      testPlayer(1, { role: 'target' }),
      testPlayer(2, { role: 'monk' }),
    ]);
    const { resolver } = deathHarness(state, [monk, target]);

    const outcome = await resolver.submit(intent(1, ['demon-ability']));

    expect(calls).toEqual([]);
    expect(outcome.preventedBy).toEqual([{ player: { seat: 2, alive: true }, plugin: 'monk' }]);
    expect(state.players[0]!.alive).toBe(true);
  });

  it('never asks the will-death hook on a piercing intent', async () => {
    let asked = 0;
    const target = plugin('target', {
      onWillDeath: async () => {
        asked += 1;
        return true;
      },
    });
    const state = testState('night', 0, [testPlayer(1, { role: 'target' })]);
    const { resolver, built } = deathHarness(state, [target]);

    const outcome = await resolver.submit(intent(1, ['demon-ability', 'pierce']));

    expect(asked).toBe(0);
    expect(built).toEqual([]);
    expect(outcome).toEqual({
      actuallyDied: [{ seat: 1, alive: false }],
      preventedBy: [],
      chainTriggered: [],
    });
    expect(state.players[0]!.alive).toBe(false);
  });

  it('asks the will-death hook only on the dying player, never on bystanders', async () => {
    const asked: number[] = [];
    const target = plugin('target', {
      onWillDeath: async (ctx) => {
        asked.push(ctx.self.seat);
        return false;
      },
    });
    const state = testState('night', 0, [
      testPlayer(1, { role: 'target' }),
      testPlayer(2, { role: 'target' }),
    ]);
    const { resolver, built } = deathHarness(state, [target]);

    const outcome = await resolver.submit(intent(1));

    expect(asked).toEqual([1]);
    expect(built).toEqual([1]);
    expect(outcome.actuallyDied).toEqual([{ seat: 1, alive: false }]);
    expect(state.players[1]!.alive).toBe(true);
  });

  it('treats a kill on a dead player as a no-op, as root and as chain', async () => {
    // 死者的一张死人票已经投掉：空操作不得把它重新发出来。
    const state = testState('night', 0, [testPlayer(1), testPlayer(3, { alive: false, votes: 0 })]);
    const { resolver, built } = deathHarness(state, []);

    const direct = await resolver.submit(intent(3));
    expect(direct).toEqual({ actuallyDied: [], preventedBy: [], chainTriggered: [] });
    expect(built).toEqual([]);
    expect(state.players[1]!.votes).toBe(0);

    // A stale reference claiming the seat is alive changes nothing: the seat
    // is the identity, the record is read fresh.
    const stale = await resolver.submit({
      target: ref(3, true),
      source: 'test' as AbilityRef,
      sourceSeat: null,
      tags: [],
    });
    expect(stale).toEqual({ actuallyDied: [], preventedBy: [], chainTriggered: [] });

    // As a chain the submission is still recorded, it just kills nobody.
    const b = plugin('b', {
      onOtherDeath: async (ctx, event) => {
        if (event.player.seat !== 1) return;
        await ctx.kill(ref(3, false));
      },
    });
    const second = testState('night', 0, [
      testPlayer(1),
      testPlayer(2, { role: 'b' }),
      testPlayer(3, { alive: false }),
    ]);
    const h2 = deathHarness(second, [b]);
    const outcome = await h2.resolver.submit(intent(1));
    expect(outcome.actuallyDied).toEqual([{ seat: 1, alive: false }]);
    expect(outcome.chainTriggered).toEqual([
      { target: { seat: 3, alive: false }, source: 'test', sourceSeat: 2, tags: [] },
    ]);
  });

  it('still notifies an audience member whom a chain death took before their turn', async () => {
    const calls: string[] = [];
    const b = plugin('b', {
      onOtherDeath: async (ctx, event) => {
        calls.push(`b:other:${event.player.seat}`);
        if (event.player.seat === 1) {
          await ctx.kill(ref(3), { tags: ['demon-ability'] });
        }
      },
    });
    const c = plugin('c', {
      onDeath: async (_ctx, event) => {
        calls.push(`c:onDeath:${event.player.seat}`);
      },
      onOtherDeath: async (_ctx, event) => {
        calls.push(`c:other:${event.player.seat}`);
      },
    });

    const state = testState('night', 0, [
      testPlayer(1),
      testPlayer(2, { role: 'b' }),
      testPlayer(3, { role: 'c' }),
    ]);
    const { resolver } = deathHarness(state, [b, c]);

    const outcome = await resolver.submit(intent(1));

    // Seat 3 was alive when seat 1 died, so it is notified even though seat 2's
    // reaction killed it first; its own death notifies seat 2 in turn.
    expect(calls).toEqual(['b:other:1', 'c:onDeath:3', 'b:other:3', 'c:other:1']);
    expect(outcome.actuallyDied).toEqual([{ seat: 1, alive: false }, { seat: 3, alive: false }]);
  });

  it('logs a storyteller entry per applied death and none for prevented ones', async () => {
    const soldier = plugin('soldier', {
      passive: {
        deathImmunity: (_ctx, subject) => subject.tags.includes('demon-ability'),
      },
    });
    const b = plugin('b', {
      onOtherDeath: async (ctx, event) => {
        if (event.player.seat !== 1) return;
        await ctx.kill(ref(4), { tags: ['pierce'] });
      },
    });
    const state = testState('night', 0, [
      testPlayer(1),
      testPlayer(2, { role: 'soldier' }),
      testPlayer(3, { role: 'b' }),
      testPlayer(4),
    ]);
    const { resolver } = deathHarness(state, [soldier, b]);

    // 被阻止的意图记录真实裁定，但不改变生死。
    await resolver.submit(intent(2, ['demon-ability']));
    expect(state.journal.entries.map(e=>e.event)).toEqual([{type:'death.resolved',seat:2,outcome:'prevented',tags:['demon-ability'],sourceSeat:null,preventedBy:[{seat:2,role:'soldier'}]}]);
    await resolver.submit(intent(1));
    expect(state.journal.entries.map(e=>e.event)).toEqual([
      {type:'death.resolved',seat:2,outcome:'prevented',tags:['demon-ability'],sourceSeat:null,preventedBy:[{seat:2,role:'soldier'}]},
      {type:'life.changed',seat:1,alive:false},
      {type:'life.changed',seat:4,alive:false},
      {type:'death.resolved',seat:4,outcome:'killed',tags:['pierce'],sourceSeat:3},
      {type:'death.resolved',seat:1,outcome:'killed',tags:[],sourceSeat:null},
    ]);
    expect(
      state.journal.entries.every(
        (entry) =>
          entry.audience.kind === 'truth' &&
          entry.day === 0 &&
          entry.phase === 'night',
      ),
    ).toBe(true);
  });

  it('throws DeathPipelineError for a seat no player occupies', async () => {
    const state = testState('night', 0, [testPlayer(1)]);
    const { resolver } = deathHarness(state, []);

    await expect(resolver.submit(intent(9))).rejects.toBeInstanceOf(DeathPipelineError);
  });
});
