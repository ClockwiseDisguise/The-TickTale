import { describe, expect, it } from 'vitest';
import type { Player } from '../src/domain/player.js';
import { applyMalady } from '../src/domain/status.js';
import type { MaladyLayer } from '../src/domain/status.js';
import type { GameState } from '../src/domain/game-state.js';
import type { QueryContext } from '../src/perception/query-context.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { ChooseContext, PluginContext } from '../src/plugin/plugin-context.js';
import type { PluginState } from '../src/plugin/plugin-state.js';
import type { RandomSource } from '../src/ports/random-source.js';
import type { Storyteller } from '../src/ports/storyteller.js';
import { changePlayerRole, RoleChangeError } from '../src/rules/role-change.js';
import { createMaladyActions } from '../src/status/malady-actions.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';

function plugin(id: string, hooks: CharacterPlugin['hooks'] = {}): CharacterPlugin {
  return { id, team: 'townsfolk', hooks };
}

/**
 * 与宿主同型的上下文构建器：`ctx.self.role` 与插件状态都跟着玩家**当下**
 * 的角色走，正好用来证明失效钩子在角色改掉之前跑。
 */
function contextBuilder(state: GameState): {
  readonly buildContext: (player: Player) => PluginContext;
  readonly states: Map<string, PluginState>;
} {
  const states = new Map<string, PluginState>();

  const buildContext = (player: Player): PluginContext => {
    const key = `${player.seat}:${player.role}`;
    let pluginState = states.get(key);
    if (!pluginState) {
      pluginState = {};
      states.set(key, pluginState);
    }

    const self = {
      seat: player.seat,
      alive: player.alive,
      role: player.role,
      team: 'townsfolk' as const,
      alignment: player.alignment,
    };

    return {
      self,
      players: state.players.map((candidate) => ({
        seat: candidate.seat,
        alive: candidate.alive,
      })),
      query: {} as QueryContext,
      storyteller: {} as Storyteller,
      random: {} as RandomSource,
      choose: {} as ChooseContext,
      state: pluginState,
      setup: { choices: {} },
      night: {
        insert: () => {},
        suppress: () => {},
        awaken: () => {},
      },
      tell: async () => {},
      learn: async () => {},
      log: async () => {},
      kill: async () => {
        throw new Error('kill is not wired in this fixture');
      },
      revive: async () => {},
      changeRole: async () => {},
      ...createMaladyActions(state, self),
    };
  };

  return { buildContext, states };
}

describe('changePlayerRole', () => {
  it('runs the old role’s onAbilityLost before replacing Player.role', async () => {
    const calls: string[] = [];
    const changes: Array<[number, string, string]> = [];

    const oldRole = plugin('old', {
      onAbilityLost: async (ctx, event) => {
        calls.push(`old:${event.reason}`);
        // 钩子跑的时候角色还没换：上下文和权威记录都还是旧角色。
        expect(ctx.self.role).toBe('old');
        expect(state.players[0]!.role).toBe('old');
      },
    });
    const newRole = plugin('new', {
      onAbilityLost: async () => {
        calls.push('new:lost');
      },
    });

    const state = testState('night', 1, [testPlayer(1, { role: 'old' })]);
    const { buildContext } = contextBuilder(state);

    await changePlayerRole(
      state,
      { registry: makeRegistry([oldRole, newRole]), buildContext },
      1,
      'new',
      {
        onRoleChanged: (seat, previousRole, nextRole) => {
          expect(state.players[0]!.role).toBe('new');
          changes.push([seat, previousRole, nextRole]);
        },
      },
    );

    expect(calls).toEqual(['old:roleChange']);
    expect(state.players[0]!.role).toBe('new');
    expect(changes).toEqual([[1, 'old', 'new']]);
  });

  it('lets the old role clean up what its ability left on other players', async () => {
    const state = testState('night', 1, [
      testPlayer(1, { role: 'poisoner' }),
      testPlayer(2),
    ]);
    const target = state.players[1]!;
    const layer = applyMalady(target, {
      applierSeat: 1,
      applierAlignment: 'good',
    });
    // 旧角色自己也在醉/毒里：清理是记账，修饰层不能把它拦掉。
    applyMalady(state.players[0]!, { applierSeat: 99, applierAlignment: 'evil' });

    const poisoner = plugin('poisoner', {
      onAbilityLost: async (ctx) => {
        await ctx.releaseMalady(
          { seat: target.seat, alive: target.alive },
          ctx.state.layer as MaladyLayer,
        );
      },
    });
    const { buildContext, states } = contextBuilder(state);
    states.set('1:poisoner', { layer });

    await changePlayerRole(
      state,
      { registry: makeRegistry([poisoner]), buildContext },
      1,
      'imp',
    );

    expect(state.players[0]!.role).toBe('imp');
    expect(target.status.layers).toEqual([]);
  });

  it('does not build a context when the old role declares no hook', async () => {
    const state = testState('night', 1, [testPlayer(1, { role: 'roleless' })]);

    await changePlayerRole(
      state,
      {
        registry: makeRegistry([]),
        buildContext: () => {
          throw new Error('a role without onAbilityLost must not need a context');
        },
      },
      1,
      'next',
    );

    expect(state.players[0]!.role).toBe('next');
  });

  it('treats writing the same role as a no-op', async () => {
    let calls = 0;
    let changed = 0;
    const role = plugin('same', {
      onAbilityLost: async () => {
        calls += 1;
      },
    });
    const state = testState('night', 1, [testPlayer(1, { role: 'same' })]);
    const { buildContext } = contextBuilder(state);

    await changePlayerRole(
      state,
      { registry: makeRegistry([role]), buildContext },
      1,
      'same',
      {
        onRoleChanged: () => {
          changed += 1;
        },
      },
    );

    expect(calls).toBe(0);
    expect(changed).toBe(0);
    expect(state.players[0]!.role).toBe('same');
  });

  it('throws RoleChangeError for an empty seat', async () => {
    const state = testState('night', 1, [testPlayer(1)]);
    const { buildContext } = contextBuilder(state);

    await expect(
      changePlayerRole(state, { registry: makeRegistry([]), buildContext }, 9, 'imp'),
    ).rejects.toBeInstanceOf(RoleChangeError);
  });
});
