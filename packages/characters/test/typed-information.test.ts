import { describe, expect, it } from 'vitest';
import { createDecisionGateway, type FreeformQuestion, type GameInformation, type PluginContext } from '@ticktale/core';
import { learnInformation, confirmAction, forcedFalseInformation } from '../src/ability/ability.js';
import { fixtureAbility, fixturePlayer, fixtureJournal } from './effect-fixture.js';

function harness(drunk = false) {
  const gateway = createDecisionGateway();
  const learned: GameInformation[] = [];
  const ctx = {
    ...fixtureJournal({ seat: 1, role: 'empath', mode: 'actual', alignment: 'good', alive: true }),
    ability: fixtureAbility('empath'), self: fixturePlayer({ seat: 1, status: { alive: true, drunk, poisoned: false } }),
    players: [fixturePlayer({ seat: 1 }), fixturePlayer({ seat: 2 })],
    scriptRoles: [{ id: 'empath', team: 'townsfolk' }, { id: 'imp', team: 'demon' }],
    storyteller: { decide: (question: FreeformQuestion<unknown>) => gateway.open({ id: 'typed' as never, kind: 'storyteller', question, parse: question.schema.parse }) },
    inform: async (info: GameInformation) => { learned.push(info); },
  } as unknown as PluginContext;
  return { ctx, gateway, learned, question: () => gateway.pending()[0]!.question as FreeformQuestion<GameInformation> };
}
describe('typed information and confirmations', () => {
  it('Vortox follows the player true Townsfolk type, including an acquired Outsider ability', () => {
    const h = harness();
    const acquired = { ...h.ctx, informationPolicy: { falseTownsfolk: true }, ability: fixtureAbility('lunatic'), scriptRoles: [{ id: 'lunatic', team: 'outsider' }] } as PluginContext;
    expect(forcedFalseInformation(acquired)).toBe(true);
    expect(forcedFalseInformation({ ...acquired, self: fixturePlayer({ seat: 1, role: 'drunk', team: 'outsider' }), ability: fixtureAbility('empath', 'simulated') })).toBe(false);
  });
  it('Vortox forces a false boolean even for a poisoned Townsfolk', async () => {
    const h = harness(true); const truth: GameInformation = { type: 'demonAmongTwo', players: [{ seat: 1 }, { seat: 2 }], yes: false };
    const running = learnInformation({ ...h.ctx, informationPolicy: { falseTownsfolk: true } } as PluginContext, truth);
    expect(() => h.question().schema.parse(truth)).toThrow();
    h.gateway.answer('typed' as never, { ...truth, yes: true }); await running;
    expect(h.learned).toEqual([{ ...truth, yes: true }]);
  });
  it('Vortox offers false absence alternatives instead of confirming true absence', async () => {
    const h = harness(); const truth: GameInformation = { type: 'noExecutionToday' };
    const running = learnInformation({ ...h.ctx, informationPolicy: { falseTownsfolk: true } } as PluginContext, truth);
    expect(h.question().form).toMatchObject({ type: 'information', shape: 'choice' });
    expect(() => h.question().schema.parse(truth)).toThrow();
    const lie = { type: 'executedRole', player: { seat: 2 }, role: 'empath' };
    h.gateway.answer('typed' as never, lie); await running;
    expect(h.learned).toEqual([lie]);
  });
  it.each<GameInformation>([{ type: 'evilNeighborCount', count: 0 }, { type: 'demonAmongTwo', players: [{ seat: 1 }, { seat: 2 }], yes: false }])('healthy $type awaits an exact storyteller answer', async truth => {
    const h = harness(); const running = learnInformation(h.ctx, truth);
    expect(h.learned).toEqual([]);
    expect(h.question().form).toMatchObject({ type: 'information', editable: false });
    expect(() => h.gateway.answer('typed' as never, { ...truth, type: 'arbitrary' })).toThrow();
    h.gateway.answer('typed' as never, truth); await running;
    expect(h.learned).toEqual([truth]);
  });
  it('impaired Empath permits truth but rejects negative, excessive and foreign information', async () => {
    const h = harness(true); const running = learnInformation(h.ctx, { type: 'evilNeighborCount', count: 0 });
    expect(h.question().form).toMatchObject({ type: 'information', shape: 'number', min: 0, max: 2, editable: true });
    for (const answer of [{ type: 'evilNeighborCount', count: -1 }, { type: 'evilNeighborCount', count: 3 }, { type: 'playerRole', role: 'imp' }]) expect(() => h.question().schema.parse(answer)).toThrow();
    h.gateway.answer('typed' as never, { type: 'evilNeighborCount', count: 0 }); await running;
    expect(h.learned[0]).toEqual({ type: 'evilNeighborCount', count: 0 });
  });
  it('role information fixes queried player and limits roles to the script', async () => {
    const h = harness(true); const truth: GameInformation = { type: 'playerRole', player: { seat: 2 }, role: 'empath' };
    const running = learnInformation(h.ctx, truth);
    expect(h.question().form).toMatchObject({ type: 'information', shape: 'role', targets: [2], roles: ['empath', 'imp'] });
    expect(() => h.question().schema.parse({ ...truth, player: { seat: 1 } })).toThrow();
    expect(() => h.question().schema.parse({ ...truth, role: 'invented' })).toThrow();
    h.gateway.answer('typed' as never, { ...truth, role: 'imp' }); await running;
    expect(h.learned).toEqual([{ ...truth, role: 'imp' }]);
  });
  it('effect confirmation requires the exact acknowledgment before continuing', async () => {
    const h = harness(); let complete = false;
    const running = confirmAction(h.ctx, { action: 'poison', targets: [2], impaired: false, protected: true }).then(() => { complete = true; });
    expect(complete).toBe(false);
    expect(h.question().form).toEqual({ type: 'confirmation' });
    expect(() => h.gateway.answer('typed' as never, true)).toThrow();
    h.gateway.answer('typed' as never, { confirmed: true }); await running;
    expect(complete).toBe(true);
  });
});
