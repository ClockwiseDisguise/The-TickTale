import { expect, it } from 'vitest';
import { createTestHost } from './production-test-host.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';
import type { PlayerRef } from '../src/domain/player-ref.js';
import { createDecisionGateway } from '../src/ports/decision-gateway.js';
import { createStubDecisionGateway } from '../src/testing/index.js';
import { journalEntriesFor } from '../src/journal/index.js';

it('选人观察在能力继续前完成，后续现读醉毒及阵营，真相日志不公开', async () => {
  const registry = makeRegistry([{ id: 'target', team: 'outsider', hooks: { onChosen: async (ctx, event) => {
    await ctx.update(draft => { draft.effects.create({ target: event.chooser.seat, kind: 'drunk' }); });
    await ctx.changeAlignment(ctx.self, 'evil');
  } } }]);
  const state = testState('night', 1, [testPlayer(1), testPlayer(2, { role: 'target' })]);
  const host = createTestHost(state, registry, createStubDecisionGateway([[2]]));
  const actor = host.factory.buildContext(state.players[0]!);
  await actor.choose.player({ prompt: 'choose', candidates: [{ seat: 2, alive: true }] });
  expect(actor.self.status.drunk).toBe(true);
  expect(state.players[1]!.alignment).toBe('evil');
  expect(state.journal.entries.some(entry => entry.event.type === 'alignment.changed')).toBe(true);
  expect(journalEntriesFor(state.journal, { kind: 'player', seat: 2 })).toEqual([]);
});

it('不把白天选择送入夜间选择观察，模拟模式仍明确标识', async () => {
  const modes: string[] = [];
  const registry = makeRegistry([{ id: 'target', team: 'outsider', hooks: { onChosen: async (_ctx, event) => { modes.push(event.mode); } } }]);
  const state = testState('day', 1, [testPlayer(1), testPlayer(2, { role: 'target' })]);
  const host = createTestHost(state, registry, createStubDecisionGateway([[2], [2]]));
  await host.factory.buildContext(state.players[0]!).choose.player({ prompt: 'day', candidates: [{ seat: 2, alive: true }] });
  state.phase = 'night';
  await host.factory.buildContext(state.players[0]!).simulate('target', ['simulated']).choose.player({ prompt: 'night', candidates: [{ seat: 2, alive: true }] });
  expect(modes).toEqual(['simulated']);
});

it.each(['native','storyteller','delegated'] as const)('gates %s target callbacks after recording the accepted choice', async path => {
  const observed: number[] = [];
  const registry = makeRegistry([
    {id:'observer',team:'townsfolk',hooks:{onChosen:async (_ctx,event)=>{observed.push(event.chooser.seat);}}},
    {id:'source',team:'townsfolk',hooks:{}},
  ]);
  const state = testState('night',1,[testPlayer(1,{role:'source'}),testPlayer(2,{role:'observer'}),testPlayer(3)]);
  const gateway = createDecisionGateway();
  const {factory} = createTestHost(state,registry,gateway);
  const actor = factory.buildContext(state.players[0]!);
  const choose = path === 'native' ? actor.choose : path === 'delegated' ? actor.chooseFor(actor.players[2]!) :
    factory.buildGrantedContext!(await actor.grantAbility!({seat:0,role:'source',granter:null})).choose;
  const gates: number[][] = [];
  for (const allow of [false,true]) {
    const options = {prompt:'choose',candidates:[{seat:2,alive:true}],onChosenWhen:async (picked:readonly PlayerRef[]) => {
      const receipt = state.journal.entries.at(-1)!;
      expect(receipt.event.type).toBe(path === 'storyteller' ? 'ruling.made' : 'choice.made');
      expect(observed).toEqual([]);
      gates.push(picked.map(p=>p.seat));
      return allow;
    }};
    const choice = allow ? choose.players({...options,count:1}) : choose.player(options);
    const [pending] = gateway.pending();
    expect(pending?.question).not.toHaveProperty('onChosenWhen');
    expect(pending?.ownerSeat).toBe(path === 'storyteller' ? undefined : path === 'delegated' ? 3 : 1);
    gateway.answer(pending!.id,[2]);
    const result = await choice;
    expect(result).toEqual(allow ? [{seat:2,alive:true}] : {seat:2,alive:true});
    expect(gateway.pending()).toHaveLength(0);
    expect(observed).toHaveLength(Number(allow));
  }
  expect(gates).toEqual([[2],[2]]);
  expect(observed).toEqual([path === 'storyteller' ? 0 : path === 'delegated' ? 3 : 1]);
  if (path === 'delegated') {
    const original = choose.player({prompt:'unobserved',candidates:[actor.players[1]!]});
    gateway.answer(gateway.pending()[0]!.id,[2]);
    await original;
    expect(observed).toEqual([3]);
  }
});
