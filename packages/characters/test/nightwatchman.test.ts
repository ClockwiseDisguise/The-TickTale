import { describe, expect, it } from 'vitest';
import { nightwatchman } from '../src/townsfolk/nightwatchman.js';
import { visitRolesFixture } from './visit-roles-fixture.js';

describe('Nightwatchman', () => {
  it('delivers a sourced private ability receipt to the chosen player without counting their own wake', async () => {
    const h = visitRolesFixture(nightwatchman, [[2]]);
    await h.run(); await h.run();
    expect(h.received()).toEqual([{ type: 'nightwatchmanKnown', player: { seat: 1 } }]);
    expect(h.receipts()[0]).toMatchObject({ audience: { kind: 'seat', seat: 2 }, event: { channel: 'ability', recipientSeat: 2 } });
    const actionId = h.receipts()[0]!.actionId;
    expect(actionId).toBeDefined();
    expect(h.state.journal.entries.find(entry => entry.actionId === actionId && entry.event.type === 'action.started'))
      .toMatchObject({ actorSeat: 1, event: { role: 'nightwatchman', mode: 'actual' } });
    expect(h.context().state.usesRemaining?.nightwatchman).toBe(0);
  });

  it('may decline on the first night and use the ability on a later night', async () => {
    const h = visitRolesFixture(nightwatchman, [[], [2]]);
    await h.run(); expect(h.received()).toEqual([]);
    expect(h.context().state.usesRemaining?.nightwatchman).toBeUndefined();
    await h.run(); expect(h.received()).toHaveLength(1);
    expect(h.state.nightAwakened).toEqual([1]);
  });

  it('can choose a dead other player', async () => {
    const h = visitRolesFixture(nightwatchman, [[2]]); h.state.players[1]!.alive = false;
    await h.run(); expect(h.received()).toHaveLength(1);
  });

  it('allows choosing self under the current official any-player wording', async () => {
    const h = visitRolesFixture(nightwatchman, [[1]]);
    await h.run(); expect(h.received()).toEqual([{ type: 'nightwatchmanKnown', player: { seat: 1 } }]);
    expect(h.receipts()[0]).toMatchObject({ audience: { kind: 'seat', seat: 1 } });
  });

  it.each(['drunk', 'poisoned'] as const)('consumes the ability but sends nothing when the source is %s', async kind => {
    const h = visitRolesFixture(nightwatchman, [[2]]); await h.afflict(1, kind);
    await h.run(); await h.run(); expect(h.received()).toEqual([]);
    expect(h.context().state.usesRemaining?.nightwatchman).toBe(0);
  });

  it.each(['drunk', 'poisoned'] as const)('still notifies a %s recipient because the source ability is healthy', async kind => {
    const h = visitRolesFixture(nightwatchman, [[2]]); await h.afflict(2, kind);
    await h.run(); expect(h.received()).toEqual([{ type: 'nightwatchmanKnown', player: { seat: 1 } }]);
    expect(h.state.nightAwakened).toEqual([1]);
    expect(h.context().state.usesRemaining?.nightwatchman).toBe(0);
  });

  it('Vortox tells the recipient that a different player is the Nightwatchman', async () => {
    const h = visitRolesFixture(nightwatchman, [[2], [3]]);
    await nightwatchman.hooks.onFirstNight!({ ...h.nightContext(), informationPolicy: { falseTownsfolk: true } });
    expect(h.received()).toEqual([{ type: 'nightwatchmanKnown', player: { seat: 3 } }]);
    expect(h.context().history.resolutions.at(-1)).toMatchObject({ reason: 'vortox', referenceMessage: { type: 'nightwatchmanKnown', player: { seat: 1 } } });
  });

  it('Vortox rejects the true source player as the false notification', async () => {
    const h = visitRolesFixture(nightwatchman, [[2], [1]]);
    await expect(nightwatchman.hooks.onFirstNight!({ ...h.nightContext(), informationPolicy: { falseTownsfolk: true } })).rejects.toThrow();
    expect(h.received()).toEqual([]);
  });

  it('Vortox still sends false information to a poisoned recipient', async () => {
    const h = visitRolesFixture(nightwatchman, [[2], [3]]); await h.afflict(2, 'poisoned');
    await nightwatchman.hooks.onFirstNight!({ ...h.nightContext(), informationPolicy: { falseTownsfolk: true } });
    expect(h.received()).toEqual([{ type: 'nightwatchmanKnown', player: { seat: 3 } }]);
  });

  it('rechecks source impairment after the storyteller finishes the Vortox judgement', async () => {
    const h = visitRolesFixture(nightwatchman, [[2], [3]]);
    const ctx = h.nightContext();
    const decide = ctx.storyteller.decide;
    await nightwatchman.hooks.onFirstNight!(Object.create(ctx, { informationPolicy: { value: { falseTownsfolk: true } }, storyteller: { value: { decide: async (question: Parameters<typeof decide>[0]) => {
      const answer = await decide(question); await h.afflict(1, 'poisoned'); return answer;
    } } } }));
    expect(h.received()).toEqual([]);
    expect(h.context().state.usesRemaining?.nightwatchman).toBe(0);
  });

  it.each(['dead', 'inactive'])('does not prompt a %s Nightwatchman', async condition => {
    const h = visitRolesFixture(nightwatchman, []);
    if (condition === 'dead') h.state.players[0]!.alive = false;
    const ctx = h.nightContext();
    await nightwatchman.hooks.onFirstNight!(condition === 'inactive' ? { ...ctx, ability: { ...ctx.ability, active: false } } : ctx);
    expect(h.questions).toEqual([]);
  });

  it('simulated Nightwatchman consumes its own memory without leaking a notification', async () => {
    const h = visitRolesFixture(nightwatchman, [[2]]);
    const ctx = h.nightContext();
    await nightwatchman.hooks.onFirstNight!(Object.assign(ctx.simulate('nightwatchman', ['falseAbility']), { nightNumber: 1 }));
    expect(h.received()).toEqual([]);
    expect(h.context().state.usesRemaining?.nightwatchman).toBeUndefined();
    expect(h.context().state.falseAbility).toMatchObject({ usesRemaining: { nightwatchman: 0 } });
  });
});
