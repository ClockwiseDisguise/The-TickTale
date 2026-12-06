import { describe, expect, it } from 'vitest';
import type { Team } from '../src/domain/alignment.js';
import type { Player } from '../src/domain/player.js';
import { impair } from './effect-fixture.js';
import {
  createIdentityRegistrationResolver,
  IdentityRegistrationError,
} from '../src/registration/identity-registration.js';
import type { IdentityRegistrationResolverDeps } from '../src/registration/identity-registration.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { CharacterHooks, IdentityRegistrationEvent } from '../src/plugin/hooks.js';
import type { PluginContext } from '../src/plugin/plugin-context.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';
import { createRegistrationPlanner } from '../src/registration/registration-options.js';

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
): IdentityRegistrationResolverDeps {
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

it('rejects a pending registration after the subject becomes poisoned, without recording its stale answer', async () => {
  const state = testState('night', 0, [testPlayer(1, { role: 'recluse' })]);
  let finish!: () => void;
  let opened!: () => void;
  const ready = new Promise<void>(resolve => { opened = resolve; });
  const waiting = new Promise<void>(resolve => { finish = resolve; });
  const registrar = plugin('recluse', { onIdentityRegistration: async (_ctx, event) => {
    opened(); await waiting;
    return { ...event.truth, role: 'imp', team: 'demon' };
  } }, 'outsider');
  const resolver = createIdentityRegistrationResolver(state, makeDeps([registrar, plugin('imp', {}, 'demon')]));
  const pending = resolver(ref(1), 'role', 2);
  await ready;
  impair(state.players[0]!, 'poisoned');
  finish();
  await expect(pending).rejects.toThrow('stale identity registration');
  expect(state.journal.entries.some(entry => entry.event.type === 'registration.resolved')).toBe(false);
});

describe('pure registration plans',()=>{
  function fixture(){
    const state=testState('night',0,[testPlayer(1,{role:'recluse'})]);
    let responderCalls=0;
    const deps=makeDeps([plugin('recluse',{
      onIdentityRegistration:(_ctx,event)=>{responderCalls++;return event.truth;},
      onIdentityRegistrationOptions:(_ctx,event)=>[event.truth,{...event.truth,alignment:'evil'}],
    },'outsider')]);
    const source={actionId:'action:1',actionKey:'count',askerSeat:2,abilityRole:'empath',abilityInstanceId:'instance:1',abilityMode:'actual' as const};
    const planner=createRegistrationPlanner(state,{...deps,authority:()=>JSON.stringify([state.phase,state.dayNumber,state.players]),source:()=>source});
    return {state,planner,source,responderCalls:()=>responderCalls};
  }
  it('prepares stable pure candidates, separates reading purposes and records only committed changes',async()=>{
    const {state,planner,responderCalls}=fixture();
    const reads=[{player:ref(1),reading:'alignment' as const,purpose:'evilNeighborCount' as const}];
    const plan=await planner.prepare(reads,{queryId:'logical-query'});
    expect(await planner.prepare(reads,{queryId:'logical-query'})).toBe(plan);
    expect(state.journal.entries).toHaveLength(0); expect(responderCalls()).toBe(0);
    const query=plan.queries[0]!;
    expect(query.scope).toMatchObject({queryId:'logical-query',actionId:'action:1',abilityInstanceId:'instance:1',reading:'alignment',purpose:'evilNeighborCount'});
    const choices=[{queryId:query.id,identity:query.candidates[1]!}];
    await planner.commit(plan,choices); await planner.commit(plan,choices);
    expect(state.journal.entries).toHaveLength(1);
    expect(state.players[0]!.alignment).toBe('good');
    expect(state.journal.entries[0]).toMatchObject({event:{type:'registration.resolved',after:{alignment:'evil'},query:{queryId:'logical-query'}}});
    await expect(planner.commit(plan,[{queryId:query.id,identity:query.actual}])).rejects.toThrow('already committed');
  });
  it('validates the whole batch and rejects stale snapshots before any journal mutation',async()=>{
    const {state,planner}=fixture();
    const plan=await planner.prepare([{player:ref(1),reading:'alignment'}]);
    const query=plan.queries[0]!;
    await expect(planner.commit(plan,[{queryId:query.id,identity:{...query.actual,role:'unknown'}}])).rejects.toThrow('illegal');
    expect(state.journal.entries).toHaveLength(0);
    state.players[0]!.alive=false;
    await expect(planner.commit(plan,[{queryId:query.id,identity:query.candidates[1]!}])).rejects.toThrow('stale');
    expect(state.journal.entries).toHaveLength(0);
  });
  it('returns only truth for impaired registration and never fabricates unchanged facts',async()=>{
    const {state,planner}=fixture();
    impair(state.players[0]!,'poisoned');
    const plan=await planner.prepare([{player:ref(1),reading:'alignment'}]);
    expect(plan.queries[0]!.candidates).toEqual([plan.queries[0]!.actual]);
    await planner.commit(plan,[{queryId:plan.queries[0]!.id,identity:plan.queries[0]!.actual}]);
    expect(state.journal.entries).toHaveLength(0);
  });
});

describe('identity registration resolver', () => {
  it('rejects an unoccupied seat for either identity reading', async () => {
    const state = testState('night', 0, [testPlayer(1, { role: 'soldier' })]);
    const resolver = createIdentityRegistrationResolver(state, makeDeps([plugin('soldier')]));
    await expect(resolver(ref(9), 'role')).rejects.toBeInstanceOf(IdentityRegistrationError);
    await expect(resolver(ref(9), 'alignment')).rejects.toBeInstanceOf(IdentityRegistrationError);
  });
  it('passes the truth through when the plugin has no responder', async () => {
    const state = testState('night', 0, [
      testPlayer(1, { role: 'spy', alignment: 'evil' }),
    ]);
    const built: BuiltContext[] = [];
    const resolver = createIdentityRegistrationResolver(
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
    let seen: IdentityRegistrationEvent | undefined;
    const recluse = plugin(
      'recluse',
      {
        onIdentityRegistration: (_ctx, event) => {
          seen = event;
          return { ...event.truth, alignment: 'evil' };
        },
      },
      'outsider',
    );

    const built: BuiltContext[] = [];
    const resolver = createIdentityRegistrationResolver(state, makeDeps([recluse], built));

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
    let seen: IdentityRegistrationEvent | undefined;
    const recluse = plugin(
      'recluse',
      {
        onIdentityRegistration: (_ctx, event) => {
          seen = event;
          return event.truth;
        },
      },
      'outsider',
    );

    const resolver = createIdentityRegistrationResolver(state, makeDeps([recluse]));
    await resolver(ref(1), 'role');

    expect(seen?.askerSeat).toBeNull();
  });

  it('lets the trusted responder define registration while poisoned', async () => {
    const state = testState('night', 0, [testPlayer(1, { role: 'recluse' })]);
    impair(state.players[0]!, 'poisoned');
    let called = false;
    const recluse = plugin(
      'recluse',
      {
        onIdentityRegistration: (_ctx, event) => {
          called = true;
          return { ...event.truth, alignment: 'evil' };
        },
      },
      'outsider',
    );

    const built: BuiltContext[] = [];
    const resolver = createIdentityRegistrationResolver(state, makeDeps([recluse], built));

    await expect(resolver(ref(1), 'role')).resolves.toEqual({
      seat: 1,
      role: 'recluse',
      team: 'outsider',
      alignment: 'evil',
    });
    expect(called).toBe(true);
    expect(built).toHaveLength(1);
  });

  it('still calls the responder for a dead subject', async () => {
    const state = testState('night', 0, [
      testPlayer(1, { role: 'recluse', alive: false }),
    ]);
    let called = false;
    const recluse = plugin(
      'recluse',
      {
        onIdentityRegistration: (_ctx, event) => {
          called = true;
          return { ...event.truth, alignment: 'evil' };
        },
      },
      'outsider',
    );

    const built: BuiltContext[] = [];
    const resolver = createIdentityRegistrationResolver(state, makeDeps([recluse], built));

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
        onIdentityRegistration: (_ctx, event) => ({
          ...event.truth,
          team: 'townsfolk',
          alignment: 'good',
        }),
      },
      'minion',
    );

    const resolver = createIdentityRegistrationResolver(state, makeDeps([spy]));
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
    const resolver = createIdentityRegistrationResolver(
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
        onIdentityRegistration: (_ctx, event) => {
          calls += 1;
          return { ...event.truth, alignment: 'evil' };
        },
      },
      'outsider',
    );

    const resolver = createIdentityRegistrationResolver(state, makeDeps([recluse]));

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
    const readings: IdentityRegistrationEvent['reading'][] = [];
    let calls = 0;
    const recluse = plugin(
      'recluse',
      {
        onIdentityRegistration: (_ctx, event) => {
          calls += 1;
          readings.push(event.reading);
          return event.reading === 'alignment'
            ? { ...event.truth, alignment: 'evil' }
            : { ...event.truth, role: 'imp', team: 'demon' };
        },
      },
      'outsider',
    );

    const resolver = createIdentityRegistrationResolver(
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
        onIdentityRegistration: (_ctx, event) => {
          calls += 1;
          if (calls === 1) {
            throw new Error('storyteller unavailable');
          }
          return event.truth;
        },
      },
      'outsider',
    );

    const resolver = createIdentityRegistrationResolver(state, makeDeps([recluse]));

    await expect(resolver(ref(1), 'role')).rejects.toThrow('storyteller unavailable');
    await expect(resolver(ref(1), 'role')).resolves.toMatchObject({ seat: 1 });
    expect(calls).toBe(2);
  });

  it('rejects an answer for another seat', async () => {
    const state = testState('night', 0, [testPlayer(1, { role: 'recluse' })]);
    const recluse = plugin(
      'recluse',
      {
        onIdentityRegistration: (_ctx, event) => ({ ...event.truth, seat: 2 }),
      },
      'outsider',
    );

    const resolver = createIdentityRegistrationResolver(state, makeDeps([recluse]));
    await expect(resolver(ref(1), 'role')).rejects.toBeInstanceOf(IdentityRegistrationError);
  });

  it('rejects an answer with an unregistered role', async () => {
    const state = testState('night', 0, [testPlayer(1, { role: 'recluse' })]);
    const recluse = plugin(
      'recluse',
      {
        onIdentityRegistration: (_ctx, event) => ({ ...event.truth, role: 'ghost' }),
      },
      'outsider',
    );

    const resolver = createIdentityRegistrationResolver(state, makeDeps([recluse]));
    await expect(resolver(ref(1), 'role')).rejects.toBeInstanceOf(IdentityRegistrationError);
  });


});
