import { describe, expect, it } from 'vitest';
import { applyMalady } from '../src/domain/status.js';
import type { PlayerStatus } from '../src/domain/status.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { CharacterHooks } from '../src/plugin/hooks.js';
import type { PluginContext } from '../src/plugin/plugin-context.js';
import {
  createStatusResolver,
  createTrueStatusResolver,
  StatusQueryError,
} from '../src/status/status-resolver.js';
import type { StatusResolverDeps } from '../src/status/status-resolver.js';
import type { StatusQueryEvent } from '../src/plugin/hooks.js';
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
): StatusResolverDeps {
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
    applyMalady(state.players[0]!, {
      applierSeat: null,
      applierAlignment: 'evil',
      expires: 'dusk',
    });

    const built: BuiltContext[] = [];
    const resolver = createStatusResolver(state, makeDeps([plugin('poisoner')], built));

    await expect(resolver(ref(1), 2)).resolves.toEqual({
      alive: true,
      drunk: false,
      poisoned: true,
    });
    expect(built).toHaveLength(0); // no responder, no context assembly
  });

  it('answers with the responder return value, not the truth', async () => {
    // Zombuul-style registration: even while dead, might register as alive.
    const state = testState('night', 0, [
      testPlayer(1, { role: 'zombuul', alignment: 'evil', alive: false }),
    ]);
    let seen: StatusQueryEvent | undefined;
    const zombuul = plugin('zombuul', {
      onStatusQuery: (_ctx, event) => {
        seen = event;
        return { ...event.truth, alive: true };
      },
    });

    const built: BuiltContext[] = [];
    const resolver = createStatusResolver(state, makeDeps([zombuul], built));

    const answer: PlayerStatus = await resolver(ref(1, false), 3);
    expect(answer).toEqual({ alive: true, drunk: false, poisoned: false });
    expect(seen).toEqual({
      askerSeat: 3,
      truth: { alive: false, drunk: false, poisoned: false },
    });
    // The responder runs with the asked player's own record, not the asker's.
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
    let seen: StatusQueryEvent | undefined;
    const inquisitive = plugin('inquisitive', {
      onStatusQuery: (_ctx, event) => {
        seen = event;
        return event.truth;
      },
    });

    const resolver = createStatusResolver(state, makeDeps([inquisitive]));
    await resolver(ref(1));

    expect(seen).toEqual({
      askerSeat: null,
      truth: { alive: true, drunk: false, poisoned: false },
    });
  });

  it('reads the truth from the state at query time', async () => {
    const state = testState('night', 0, [testPlayer(1)]);
    const built: BuiltContext[] = [];
    const resolver = createStatusResolver(state, makeDeps([], built));

    await expect(resolver(ref(1))).resolves.toEqual({
      alive: true,
      drunk: false,
      poisoned: false,
    });

    applyMalady(state.players[0]!, { applierSeat: 2, applierAlignment: 'evil', expires: 'dusk' });
    await expect(resolver(ref(1))).resolves.toEqual({
      alive: true,
      drunk: false,
      poisoned: true,
    });
  });

  it('throws StatusQueryError for a seat no player occupies', async () => {
    const state = testState('night', 0, [testPlayer(1)]);
    const resolver = createStatusResolver(state, makeDeps([]));

    await expect(resolver(ref(9))).rejects.toBeInstanceOf(StatusQueryError);
  });
});

describe('trueStatus resolver', () => {
  it('returns the authoritative truth even when the responder would lie', async () => {
    // Zombuul-style: the registered answer says alive, the truth stays dead.
    const state = testState('night', 0, [
      testPlayer(1, { role: 'zombuul', alignment: 'evil', alive: false }),
    ]);
    const zombuul = plugin('zombuul', {
      onStatusQuery: (_ctx, event) => ({ ...event.truth, alive: true }),
    });

    const built: BuiltContext[] = [];
    const registered = createStatusResolver(state, makeDeps([zombuul], built));
    const trueStatus = createTrueStatusResolver(state);

    await expect(registered(ref(1, false))).resolves.toEqual({
      alive: true,
      drunk: false,
      poisoned: false,
    });
    await expect(trueStatus(ref(1, false))).resolves.toEqual({
      alive: false,
      drunk: false,
      poisoned: false,
    });
    expect(built).toHaveLength(1); // only the registered path builds a context
  });

  it('ignores the responder entirely and reads the state fresh', async () => {
    const state = testState('night', 0, [testPlayer(1, { role: 'liar', alignment: 'good' })]);
    const liar = plugin('liar', {
      onStatusQuery: () => ({ alive: false, drunk: false, poisoned: false }),
    });

    const built: BuiltContext[] = [];
    const registered = createStatusResolver(state, makeDeps([liar], built));
    const trueStatus = createTrueStatusResolver(state);

    // The registered path answers with the lie...
    await expect(registered(ref(1))).resolves.toEqual({
      alive: false,
      drunk: false,
      poisoned: false,
    });
    expect(built).toHaveLength(1);
    // ...while the truth channel reads the state and builds no context.
    await expect(trueStatus(ref(1))).resolves.toEqual({
      alive: true,
      drunk: false,
      poisoned: false,
    });
    expect(built).toHaveLength(1);

    applyMalady(state.players[0]!, { applierSeat: 2, applierAlignment: 'good', expires: 'dusk' });
    await expect(trueStatus(ref(1))).resolves.toEqual({
      alive: true,
      drunk: true,
      poisoned: false,
    });
    expect(built).toHaveLength(1);
  });

  it('throws StatusQueryError for a seat no player occupies', async () => {
    const state = testState('night', 0, [testPlayer(1)]);
    const trueStatus = createTrueStatusResolver(state);

    await expect(trueStatus(ref(9))).rejects.toBeInstanceOf(StatusQueryError);
  });
});
