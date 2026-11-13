import { describe, expect, it } from 'vitest';
import { impair } from './effect-fixture.js';
import type { PlayerStatus } from '../src/domain/status.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { CharacterHooks } from '../src/plugin/hooks.js';
import type { PluginContext } from '../src/plugin/plugin-context.js';
import {
  createStatusRegistrationResolver,
  StatusRegistrationError,
} from '../src/registration/status-registration.js';
import type { StatusRegistrationResolverDeps } from '../src/registration/status-registration.js';
import type { StatusRegistrationEvent } from '../src/plugin/hooks.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';
import type { Player } from '../src/domain/player.js';

interface BuiltContext {
  readonly player: Player;
  readonly context: PluginContext;
}

function plugin(id: string, hooks: Partial<CharacterHooks> = {}): CharacterPlugin {
  return { id, team: 'townsfolk', hooks: hooks as CharacterHooks };
}

function makeDeps(
  plugins: readonly CharacterPlugin[],
  built: BuiltContext[] = [],
): StatusRegistrationResolverDeps {
  return {
    registry: makeRegistry(plugins),
    buildContext: (player) => {
      const context = {
        self: {
          seat: player.seat,
          alive: player.alive,
          role: player.role,
          team: 'townsfolk',
          alignment: player.alignment,
        },
      } as PluginContext;
      built.push({ player, context });
      return context;
    },
  };
}

const ref = (seat: number, alive = true) => ({ seat, alive });

describe('status resolver', () => {
  it('passes the truth through when the plugin has no responder', async () => {
    const state = testState('night', 0, [testPlayer(1, { role: 'poisoner', alignment: 'evil' })]);
    impair(state.players[0]!, 'poisoned');

    const built: BuiltContext[] = [];
    const resolver = createStatusRegistrationResolver(state, makeDeps([plugin('poisoner')], built));

    await expect(resolver(ref(1), 2)).resolves.toEqual({
      alive: true,
      drunk: false,
      poisoned: true,
    });
    expect(built).toHaveLength(0); // 没有应答者，就不去拼上下文
  });

  it('answers with the responder return value, not the truth', async () => {
    // 僵王式登记：就算死了，也可能登记成活人。
    const state = testState('night', 0, [
      testPlayer(1, { role: 'zombuul', alignment: 'evil', alive: false }),
    ]);
    let seen: StatusRegistrationEvent | undefined;
    const zombuul = plugin('zombuul', {
      onStatusRegistration: (_ctx, event) => {
        seen = event;
        return { ...event.truth, alive: true };
      },
    });

    const built: BuiltContext[] = [];
    const resolver = createStatusRegistrationResolver(state, makeDeps([zombuul], built));

    const answer: PlayerStatus = await resolver(ref(1, false), 3);
    expect(answer).toEqual({ alive: true, drunk: false, poisoned: false });
    expect(seen).toEqual({
      askerSeat: 3,
      truth: { alive: false, drunk: false, poisoned: false },
    });
    // 应答者跑的时候用的是被查玩家自己的记录，不是询问者的。
    expect(built).toHaveLength(1);
    expect(built[0]?.player).toBe(state.players[0]);
    expect(built[0]?.context.self).toEqual({
      seat: 1,
      alive: false,
      role: 'zombuul',
      team: 'townsfolk',
      alignment: 'evil',
    });
  });

  it('defaults the asker seat to null when the host queries on its own behalf', async () => {
    const state = testState('night', 0, [testPlayer(1, { role: 'inquisitive' })]);
    let seen: StatusRegistrationEvent | undefined;
    const inquisitive = plugin('inquisitive', {
      onStatusRegistration: (_ctx, event) => {
        seen = event;
        return event.truth;
      },
    });

    const resolver = createStatusRegistrationResolver(state, makeDeps([inquisitive]));
    await resolver(ref(1));

    expect(seen).toEqual({
      askerSeat: null,
      truth: { alive: true, drunk: false, poisoned: false },
    });
  });

  it('reads the truth from the state at query time', async () => {
    const state = testState('night', 0, [testPlayer(1)]);
    const built: BuiltContext[] = [];
    const resolver = createStatusRegistrationResolver(state, makeDeps([], built));

    await expect(resolver(ref(1))).resolves.toEqual({
      alive: true,
      drunk: false,
      poisoned: false,
    });

    impair(state.players[0]!, 'poisoned');
    await expect(resolver(ref(1))).resolves.toEqual({
      alive: true,
      drunk: false,
      poisoned: true,
    });
  });

  it('throws StatusRegistrationError for a seat no player occupies', async () => {
    const state = testState('night', 0, [testPlayer(1)]);
    const resolver = createStatusRegistrationResolver(state, makeDeps([]));

    await expect(resolver(ref(9))).rejects.toBeInstanceOf(StatusRegistrationError);
  });
});
