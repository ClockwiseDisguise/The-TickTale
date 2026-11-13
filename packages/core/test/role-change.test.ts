import { trustedContextFields } from './trusted-context-fields.js';
import { describe, expect, it } from 'vitest';
import type { Player } from '../src/domain/player.js';
import { statusOf } from '../src/domain/status.js';
import { impair } from './effect-fixture.js';
import type { EffectId } from '../src/status/status-effects.js';
import type { GameState } from '../src/domain/game-state.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { ChooseContext, PluginContext } from '../src/plugin/plugin-context.js';
import type { PluginState } from '../src/plugin/plugin-state.js';
import type { RandomSource } from '../src/ports/random-source.js';
import type { Storyteller } from '../src/ports/storyteller.js';
import { changePlayerRole, RoleChangeError } from '../src/rules/role-change.js';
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


    return {
      ...trustedContextFields(state, player, pluginState),
      storyteller: {} as Storyteller,
      random: {} as RandomSource,
      choose: {} as ChooseContext,
      setup: { choices: {} },
      night: {
        insert: () => {},
        suppress: () => {},
        suppressWake: () => {},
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
    const layer = impair(target, 'drunk');
    // 旧角色自己也在醉/毒里：清理是记账，修饰层不能把它拦掉。
    impair(state.players[0]!, 'poisoned');

    const poisoner = plugin('poisoner', {
      onAbilityLost: async (ctx) => {
        await ctx.update(draft => draft.effects.end(ctx.state.layer as EffectId));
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
    expect(statusOf(target).drunk).toBe(false);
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
