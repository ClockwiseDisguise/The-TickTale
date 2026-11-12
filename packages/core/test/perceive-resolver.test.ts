import { describe, expect, it } from 'vitest';
import type { Team } from '../src/domain/alignment.js';
import type { Player } from '../src/domain/player.js';
import { applyMalady } from '../src/domain/status.js';
import {
  createPerceiveResolver,
  createTruePerceiveResolver,
  PerceiveQueryError,
} from '../src/perception/perceive-resolver.js';
import type { PerceiveResolverDeps } from '../src/perception/perceive-resolver.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { CharacterHooks, PerceiveQueryEvent } from '../src/plugin/hooks.js';
import type { PluginContext } from '../src/plugin/plugin-context.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';

interface BuiltContext {
  readonly player: Player;
  readonly context: PluginContext;
}

function plugin(
  id: string,
  hooks: Partial<CharacterHooks> = {},
  team: Team = 'townsfolk',
): CharacterPlugin {
  return { id, team, hooks: hooks as CharacterHooks };
}

function makeDeps(
  plugins: readonly CharacterPlugin[],
  built: BuiltContext[] = [],
): PerceiveResolverDeps {
  const registry = makeRegistry(plugins);
  return {
    registry,
    buildContext: (player) => {
      const context = {
        self: {
          seat: player.seat,
          alive: player.alive,
          role: player.role,
          team: registry.get(player.role)?.team ?? 'townsfolk',
          alignment: player.alignment,
        },
      } as PluginContext;
      built.push({ player, context });
      return context;
    },
  };
}

const ref = (seat: number, alive = true) => ({ seat, alive });

describe('perceive resolver', () => {
  it('passes the truth through when the plugin has no responder', async () => {
    const state = testState('night', 0, [
      testPlayer(1, { role: 'spy', alignment: 'evil' }),
    ]);
    const built: BuiltContext[] = [];
    const resolver = createPerceiveResolver(
      state,
      makeDeps([plugin('spy', {}, 'minion')], built),
    );

    await expect(resolver(ref(1), 'role', 2)).resolves.toEqual({
      seat: 1,
      role: 'spy',
      team: 'minion',
      alignment: 'evil',
    });
    expect(built).toHaveLength(0); // 没有应答者，就不去拼上下文
  });

  it('answers with the responder return value, not the truth', async () => {
    const state = testState('night', 0, [testPlayer(1, { role: 'recluse' })]);
    let seen: PerceiveQueryEvent | undefined;
    const recluse = plugin(
      'recluse',
      {
        onPerceiveQuery: (_ctx, event) => {
          seen = event;
          return { ...event.truth, alignment: 'evil' };
        },
      },
      'outsider',
    );

    const built: BuiltContext[] = [];
    const resolver = createPerceiveResolver(state, makeDeps([recluse], built));

    await expect(resolver(ref(1), 'role', 3)).resolves.toEqual({
      seat: 1,
      role: 'recluse',
      team: 'outsider',
      alignment: 'evil',
    });
    expect(seen).toEqual({
      askerSeat: 3,
      reading: 'role',
      truth: {
        seat: 1,
        role: 'recluse',
        team: 'outsider',
        alignment: 'good',
      },
    });
    // 应答者跑的时候用的是被查玩家自己的记录，不是询问者的。
    expect(built).toHaveLength(1);
    expect(built[0]?.player).toBe(state.players[0]);
    expect(built[0]?.context.self).toEqual({
      seat: 1,
      alive: true,
      role: 'recluse',
      team: 'outsider',
      alignment: 'good',
    });
  });

  it('defaults the asker seat to null when the host queries on its own behalf', async () => {
    const state = testState('night', 0, [testPlayer(1, { role: 'recluse' })]);
    let seen: PerceiveQueryEvent | undefined;
    const recluse = plugin(
      'recluse',
      {
        onPerceiveQuery: (_ctx, event) => {
          seen = event;
          return event.truth;
        },
      },
      'outsider',
    );

    const resolver = createPerceiveResolver(state, makeDeps([recluse]));
    await resolver(ref(1), 'role');

    expect(seen?.askerSeat).toBeNull();
  });

  it('does not call the responder when the subject is drunk or poisoned', async () => {
    const state = testState('night', 0, [testPlayer(1, { role: 'recluse' })]);
    applyMalady(state.players[0]!, { applierSeat: 2, applierAlignment: 'evil' });
    let called = false;
    const recluse = plugin(
      'recluse',
      {
        onPerceiveQuery: (_ctx, event) => {
          called = true;
          return { ...event.truth, alignment: 'evil' };
        },
      },
      'outsider',
    );

    const built: BuiltContext[] = [];
    const resolver = createPerceiveResolver(state, makeDeps([recluse], built));

    await expect(resolver(ref(1), 'role')).resolves.toEqual({
      seat: 1,
      role: 'recluse',
      team: 'outsider',
      alignment: 'good',
    });
    expect(called).toBe(false);
    expect(built).toHaveLength(0);
  });

  it('still calls the responder for a dead subject', async () => {
    const state = testState('night', 0, [
      testPlayer(1, { role: 'recluse', alive: false }),
    ]);
    let called = false;
    const recluse = plugin(
      'recluse',
      {
        onPerceiveQuery: (_ctx, event) => {
          called = true;
          return { ...event.truth, alignment: 'evil' };
        },
      },
      'outsider',
    );

    const built: BuiltContext[] = [];
    const resolver = createPerceiveResolver(state, makeDeps([recluse], built));

    await expect(resolver(ref(1, false), 'role')).resolves.toMatchObject({
      seat: 1,
      alignment: 'evil',
    });
    expect(called).toBe(true);
    expect(built[0]?.context.self.alive).toBe(false);
  });

  it('lets team and alignment differ independently from the role', async () => {
    // 登记是逐维度的：间谍可以保持真实角色、只被当作善良镇民。
    const state = testState('night', 0, [
      testPlayer(1, { role: 'spy', alignment: 'evil' }),
    ]);
    const spy = plugin(
      'spy',
      {
        onPerceiveQuery: (_ctx, event) => ({
          ...event.truth,
          team: 'townsfolk',
          alignment: 'good',
        }),
      },
      'minion',
    );

    const resolver = createPerceiveResolver(state, makeDeps([spy]));
    await expect(resolver(ref(1), 'role')).resolves.toEqual({
      seat: 1,
      role: 'spy',
      team: 'townsfolk',
      alignment: 'good',
    });
  });

  it('reads the truth fresh when no responder is involved', async () => {
    const state = testState('night', 0, [
      testPlayer(1, { role: 'spy', alignment: 'evil' }),
    ]);
    const resolver = createPerceiveResolver(
      state,
      makeDeps([plugin('spy', {}, 'minion')]),
    );

    await expect(resolver(ref(1), 'role')).resolves.toMatchObject({ alignment: 'evil' });
    state.players[0]!.alignment = 'good';
    await expect(resolver(ref(1), 'role')).resolves.toMatchObject({ alignment: 'good' });
  });

  it('caches the responder answer within one settlement', async () => {
    const state = testState('night', 0, [testPlayer(1, { role: 'recluse' })]);
    let calls = 0;
    const recluse = plugin(
      'recluse',
      {
        onPerceiveQuery: (_ctx, event) => {
          calls += 1;
          return { ...event.truth, alignment: 'evil' };
        },
      },
      'outsider',
    );

    const resolver = createPerceiveResolver(state, makeDeps([recluse]));

    const first = await resolver(ref(1), 'role', 2);
    const second = await resolver(ref(1), 'role', 2);
    expect(second).toBe(first);
    expect(calls).toBe(1);

    // 换一个询问者就是另一次裁定。
    await resolver(ref(1), 'role', 3);
    expect(calls).toBe(2);
  });

  it('caches role and alignment readings separately', async () => {
    const state = testState('night', 0, [testPlayer(1, { role: 'recluse' })]);
    const readings: PerceiveQueryEvent['reading'][] = [];
    let calls = 0;
    const recluse = plugin(
      'recluse',
      {
        onPerceiveQuery: (_ctx, event) => {
          calls += 1;
          readings.push(event.reading);
          return event.reading === 'alignment'
            ? { ...event.truth, alignment: 'evil' }
            : { ...event.truth, role: 'imp', team: 'demon' };
        },
      },
      'outsider',
    );

    const resolver = createPerceiveResolver(
      state,
      makeDeps([recluse, plugin('imp', {}, 'demon')]),
    );

    await expect(resolver(ref(1), 'role', 2)).resolves.toMatchObject({
      role: 'imp',
      team: 'demon',
      alignment: 'good',
    });
    await expect(resolver(ref(1), 'alignment', 2)).resolves.toMatchObject({
      role: 'recluse',
      team: 'outsider',
      alignment: 'evil',
    });
    expect(readings).toEqual(['role', 'alignment']);

    // 同一读取面重复查询才复用答案；另一面有自己的裁定。
    await resolver(ref(1), 'role', 2);
    expect(calls).toBe(2);
  });

  it('clears the cached failure so a later query can retry', async () => {
    const state = testState('night', 0, [testPlayer(1, { role: 'recluse' })]);
    let calls = 0;
    const recluse = plugin(
      'recluse',
      {
        onPerceiveQuery: (_ctx, event) => {
          calls += 1;
          if (calls === 1) {
            throw new Error('storyteller unavailable');
          }
          return event.truth;
        },
      },
      'outsider',
    );

    const resolver = createPerceiveResolver(state, makeDeps([recluse]));

    await expect(resolver(ref(1), 'role')).rejects.toThrow('storyteller unavailable');
    await expect(resolver(ref(1), 'role')).resolves.toMatchObject({ seat: 1 });
    expect(calls).toBe(2);
  });

  it('rejects an answer for another seat', async () => {
    const state = testState('night', 0, [testPlayer(1, { role: 'recluse' })]);
    const recluse = plugin(
      'recluse',
      {
        onPerceiveQuery: (_ctx, event) => ({ ...event.truth, seat: 2 }),
      },
      'outsider',
    );

    const resolver = createPerceiveResolver(state, makeDeps([recluse]));
    await expect(resolver(ref(1), 'role')).rejects.toBeInstanceOf(PerceiveQueryError);
  });

  it('rejects an answer with an unregistered role', async () => {
    const state = testState('night', 0, [testPlayer(1, { role: 'recluse' })]);
    const recluse = plugin(
      'recluse',
      {
        onPerceiveQuery: (_ctx, event) => ({ ...event.truth, role: 'ghost' }),
      },
      'outsider',
    );

    const resolver = createPerceiveResolver(state, makeDeps([recluse]));
    await expect(resolver(ref(1), 'role')).rejects.toBeInstanceOf(PerceiveQueryError);
  });

  it('throws PerceiveQueryError for a seat no player occupies', async () => {
    const state = testState('night', 0, [testPlayer(1)]);
    const registry = makeRegistry([plugin('washerwoman')]);
    const resolver = createPerceiveResolver(state, makeDeps([plugin('washerwoman')]));
    const truePerceive = createTruePerceiveResolver(state, registry);

    await expect(resolver(ref(9), 'role')).rejects.toBeInstanceOf(PerceiveQueryError);
    await expect(truePerceive(ref(9))).rejects.toBeInstanceOf(PerceiveQueryError);
  });
});

describe('truePerceive resolver', () => {
  it('returns the authoritative truth even when the responder would lie', async () => {
    const state = testState('night', 0, [testPlayer(1, { role: 'recluse' })]);
    const recluse = plugin(
      'recluse',
      {
        onPerceiveQuery: (_ctx, event) => ({ ...event.truth, alignment: 'evil' }),
      },
      'outsider',
    );

    const built: BuiltContext[] = [];
    const registered = createPerceiveResolver(state, makeDeps([recluse], built));
    const truePerceive = createTruePerceiveResolver(state, makeRegistry([recluse]));

    await expect(registered(ref(1), 'role')).resolves.toMatchObject({ alignment: 'evil' });
    await expect(truePerceive(ref(1))).resolves.toEqual({
      seat: 1,
      role: 'recluse',
      team: 'outsider',
      alignment: 'good',
    });
    expect(built).toHaveLength(1); // 只有登记那条路会拼上下文
  });

  it('ignores the responder and reads the state fresh', async () => {
    const state = testState('night', 0, [testPlayer(1, { role: 'recluse' })]);
    const recluse = plugin(
      'recluse',
      {
        onPerceiveQuery: () => ({
          seat: 1,
          role: 'recluse',
          team: 'outsider',
          alignment: 'evil',
        }),
      },
      'outsider',
    );

    const truePerceive = createTruePerceiveResolver(state, makeRegistry([recluse]));

    await expect(truePerceive(ref(1))).resolves.toMatchObject({ alignment: 'good' });
    state.players[0]!.alignment = 'evil';
    await expect(truePerceive(ref(1))).resolves.toMatchObject({ alignment: 'evil' });
  });
});
