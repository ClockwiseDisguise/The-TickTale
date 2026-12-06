import { describe, expect, it } from 'vitest';
import { impair } from './effect-fixture.js';
import type { GameState } from '../src/domain/game-state.js';
import type { Player } from '../src/domain/player.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type {
  CharacterHooks,
  GameVerdict,
  WinCheckEvent,
} from '../src/plugin/hooks.js';
import type { PluginContext } from '../src/plugin/plugin-context.js';
import {
  baseWinVerdict,
  evaluateWinCondition,
} from '../src/rules/win-condition.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';

function plugin(
  id: string,
  hooks: Partial<CharacterHooks> = {},
  team: CharacterPlugin['team'] = 'townsfolk',
): CharacterPlugin {
  return { id, team, hooks: hooks as CharacterHooks };
}

function contextFor(player: Player): PluginContext {
  return {
    self: {
      seat: player.seat,
      alive: player.alive,
      role: player.role,
      team: 'townsfolk',
      alignment: player.alignment,
    },
  } as PluginContext;
}

function harness(
  state: GameState,
  plugins: readonly CharacterPlugin[],
): {
  registry: ReturnType<typeof makeRegistry>;
  built: number[];
  run: (
    trigger: WinCheckEvent['trigger'],
    base?: GameVerdict | null,
  ) => ReturnType<typeof evaluateWinCondition>;
} {
  const registry = makeRegistry(plugins);
  const built: number[] = [];
  const run = (trigger: WinCheckEvent['trigger'], base?: GameVerdict | null) =>
    evaluateWinCondition(state, {
      registry,
      buildContext: (player) => {
        built.push(player.seat);
        return contextFor(player);
      },
    }, { trigger, base });
  return { registry, built, run };
}

const goodDemonDead: GameVerdict = { winner: 'good', reason: 'all-demons-dead' };

it.each([false, true])('aggregates simultaneous ability claims before constraints, regardless of seat order: %s', async reverse => {
  const roles = reverse ? ['evil-claim', 'good-claim'] : ['good-claim', 'evil-claim'];
  const state = testState('day', 1, roles.map((role, index) => testPlayer(index + 1, {role})));
  const h = harness(state, [
    plugin('good-claim', {winClaim: () => ({winner:'good',reason:'good-signal'})}),
    plugin('evil-claim', {winClaim: () => ({winner:'evil',reason:'evil-signal'})}),
  ]);
  expect(await h.run('execution')).toEqual({deferred:false,verdict:{winner:'good',reason:'good-signal'}});
});

it('gives an ability claim precedence over a base result, then applies generic win constraints', async () => {
  const state = testState('day',1,[testPlayer(1,{role:'claim'}),testPlayer(2,{role:'constraint'})]);
  const h = harness(state,[
    plugin('claim',{winClaim:()=>({winner:'evil',reason:'ability-result'})}),
    plugin('constraint',{winCondition:(_ctx,event)=>event.abilityClaim && event.current?.winner==='evil'?'defer':null}),
  ]);
  expect(await h.run('execution',goodDemonDead)).toEqual({deferred:true,verdict:null});
});

describe('baseWinVerdict', () => {
  it('good wins when every demon is dead', () => {
    const state = testState('day', 1, [
      testPlayer(1, { role: 'imp', alignment: 'evil', alive: false }),
      testPlayer(2),
      testPlayer(3),
      testPlayer(4),
    ]);
    const registry = makeRegistry([plugin('imp', {}, 'demon')]);
    expect(baseWinVerdict(state, registry)).toEqual(goodDemonDead);
  });

  it('evil wins when only two players are alive', () => {
    const state = testState('day', 1, [
      testPlayer(1, { role: 'imp', alignment: 'evil' }),
      testPlayer(2),
      testPlayer(3, { alive: false }),
    ]);
    const registry = makeRegistry([plugin('imp', {}, 'demon')]);
    expect(baseWinVerdict(state, registry)).toEqual({
      winner: 'evil',
      reason: 'two-players-left',
    });
  });

  it('good takes priority when both base conditions hold', () => {
    const state = testState('day', 1, [
      testPlayer(1, { role: 'imp', alignment: 'evil', alive: false }),
      testPlayer(2),
    ]);
    const registry = makeRegistry([plugin('imp', {}, 'demon')]);
    expect(baseWinVerdict(state, registry)).toEqual(goodDemonDead);
  });

  it('does not end a custom script that has no demons', () => {
    const state = testState('day', 1, [testPlayer(1), testPlayer(2), testPlayer(3)]);
    expect(baseWinVerdict(state, makeRegistry([]))).toBeNull();
  });

  it('returns null while the game is still running', () => {
    const state = testState('night', 1, [
      testPlayer(1, { role: 'imp', alignment: 'evil' }),
      testPlayer(2),
      testPlayer(3),
      testPlayer(4),
    ]);
    const registry = makeRegistry([plugin('imp', {}, 'demon')]);
    expect(baseWinVerdict(state, registry)).toBeNull();
  });
});

describe('evaluateWinCondition', () => {
  it('passes the base verdict through when nobody has the hook', async () => {
    const state = testState('day', 1, [testPlayer(1), testPlayer(2), testPlayer(3)]);
    const { run } = harness(state, [plugin('washerwoman')]);
    await expect(run('execution', goodDemonDead)).resolves.toEqual({
      deferred: false,
      verdict: goodDemonDead,
    });
  });

  it('lets plugins rewrite the current verdict in seat order', async () => {
    const seen: Array<{ seat: number; current: GameVerdict | null }> = [];
    const state = testState('day', 1, [
      testPlayer(1, { role: 'saint' }),
      testPlayer(2, { role: 'heretic' }),
    ]);
    const { run } = harness(state, [
      plugin('saint', {
        winCondition: (_ctx, event) => {
          seen.push({ seat: 1, current: event.current });
          return { winner: 'evil', reason: 'saint-executed' };
        },
      }),
      plugin('heretic', {
        winCondition: (_ctx, event) => {
          seen.push({ seat: 2, current: event.current });
          return {
            winner: event.current?.winner === 'evil' ? 'good' : 'evil',
            reason: 'heretic-swap',
          };
        },
      }),
    ]);

    await expect(run('execution', goodDemonDead)).resolves.toEqual({
      deferred: false,
      verdict: { winner: 'good', reason: 'heretic-swap' },
    });
    expect(seen).toEqual([
      { seat: 1, current: goodDemonDead },
      { seat: 2, current: { winner: 'evil', reason: 'saint-executed' } },
    ]);
  });

  it('keeps the current verdict when a plugin returns null', async () => {
    const state = testState('day', 1, [
      testPlayer(1, { role: 'saint' }),
      testPlayer(2, { role: 'bystander' }),
    ]);
    const { run } = harness(state, [
      plugin('saint', {
        winCondition: () => ({ winner: 'evil', reason: 'saint-executed' }),
      }),
      plugin('bystander', { winCondition: () => null }),
    ]);
    await expect(run('execution', null)).resolves.toEqual({
      deferred: false,
      verdict: { winner: 'evil', reason: 'saint-executed' },
    });
  });

  it('stops the chain and ends nothing when a plugin defers', async () => {
    const calls: number[] = [];
    const state = testState('day', 1, [
      testPlayer(1, { role: 'mastermind' }),
      testPlayer(2, { role: 'saint' }),
    ]);
    const { run } = harness(state, [
      plugin('mastermind', {
        winCondition: () => {
          calls.push(1);
          return 'defer';
        },
      }),
      plugin('saint', {
        winCondition: () => {
          calls.push(2);
          return { winner: 'evil', reason: 'saint-executed' };
        },
      }),
    ]);
    await expect(run('execution', goodDemonDead)).resolves.toEqual({
      deferred: true,
      verdict: null,
    });
    expect(calls).toEqual([1]);
  });

  it('asks dead owners too, since win conditions often trigger on their death', async () => {
    const state = testState('day', 1, [
      testPlayer(1, { role: 'saint', alive: false }),
      testPlayer(2),
      testPlayer(3),
    ]);
    const { run, built } = harness(state, [
      plugin('saint', {
        winCondition: (ctx) =>
          ctx.self.alive ? null : { winner: 'evil', reason: 'saint-executed' },
      }),
    ]);
    await expect(run('execution', null)).resolves.toEqual({
      deferred: false,
      verdict: { winner: 'evil', reason: 'saint-executed' },
    });
    expect(built).toEqual([1]);
  });

  it('delegates an impaired owner’s win behavior to its trusted plugin', async () => {
    const poisoned = testPlayer(1, { role: 'saint' });
    impair(poisoned, 'poisoned');
    const state = testState('day', 1, [poisoned, testPlayer(2), testPlayer(3)]);
    const { run, built } = harness(state, [
      plugin('saint', {
        winCondition: () => ({ winner: 'evil', reason: 'saint-executed' }),
      }),
    ]);
    await expect(run('execution', null)).resolves.toEqual({
      deferred: false,
      verdict: { winner: 'evil', reason: 'saint-executed' },
    });
    expect(built).toEqual([1]);
  });

  it('skips seats whose role is not registered', async () => {
    const state = testState('day', 1, [
      testPlayer(1, { role: 'unknown' }),
      testPlayer(2),
      testPlayer(3),
    ]);
    const { run, built } = harness(state, []);
    await expect(run('dawn', null)).resolves.toEqual({
      deferred: false,
      verdict: null,
    });
    expect(built).toEqual([]);
  });

  it('forwards the trigger to every plugin', async () => {
    const triggers: string[] = [];
    const state = testState('day', 1, [
      testPlayer(1, { role: 'a' }),
      testPlayer(2, { role: 'b' }),
      testPlayer(3),
    ]);
    const { run } = harness(state, [
      plugin('a', {
        winCondition: (_ctx, event) => {
          triggers.push(event.trigger);
          return null;
        },
      }),
      plugin('b', {
        winCondition: (_ctx, event) => {
          triggers.push(event.trigger);
          return null;
        },
      }),
    ]);
    await run('dawn', null);
    expect(triggers).toEqual(['dawn', 'dawn']);
  });

  it('propagates plugin errors', async () => {
    const state = testState('day', 1, [
      testPlayer(1, { role: 'broken' }),
      testPlayer(2),
      testPlayer(3),
    ]);
    const { run } = harness(state, [
      plugin('broken', {
        winCondition: () => {
          throw new Error('boom');
        },
      }),
    ]);
    await expect(run('ability', null)).rejects.toThrow('boom');
  });
});
