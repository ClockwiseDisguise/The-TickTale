import { describe, expect, it } from 'vitest';
import { baseWinVerdict, evaluateWinCondition, type CharacterPlugin } from '@ticktale/core';
import { phase12AInteractions } from '../src/interactions/phase12-a.js';
import { lleech } from '../src/demons/lleech.js';
import { slayer } from '../src/townsfolk/slayer.js';
import { mastermind } from '../src/minions/mastermind.js';
import { ogre } from '../src/outsiders/ogre.js';
import { bountyHunter } from '../src/townsfolk/bounty-hunter.js';
import { phase1aFixture as fixture } from './phase1a-fixture.js';

describe('Batch1A official jinx policies', () => {
  it('Slayer kills a non-Demon Lleech host through the real death pipeline', async () => {
    const h = fixture(lleech, [[2]], [slayer], phase12AInteractions); h.player(3).role = 'slayer'; await h.first();
    await slayer.hooks.onPublicClaim!(h.ctx(3), { player: h.player(3), claim: { type: 'slayer', target: 2, intentId: 'shot' } });
    expect(h.player(2).alive).toBe(false); expect(h.player(1).alive).toBe(false);
  });
  it('Mastermind keeps the Lleech alive, removes host poison and blocks later night attacks', async () => {
    const h = fixture(lleech, [[2]], [mastermind], phase12AInteractions); h.player(5).role = 'target'; h.player(4).role = 'mastermind';
    await h.first(); h.state.phase = 'day'; h.state.dayNumber = 1; await h.kill(2, true);
    expect(h.player(1).alive).toBe(true); expect(h.status(2).poisoned).toBe(false);
    h.state.phase = 'night'; await h.run(); expect(h.player(3).alive).toBe(true);
    h.state.phase = 'day'; h.state.dayNumber = 2;
    await mastermind.hooks.onExecution!(h.ctx(4), { player: h.player(3), died: false });
    const verdict = await evaluateWinCondition(h.state, { registry: h.registry, buildContext: p => h.ctx(p.seat) }, { trigger: 'execution', base: baseWinVerdict(h.state, h.registry) });
    expect(verdict.verdict?.winner).toBe('evil');
  });
  it('the linked extra day ends in good victory when the Mastermind changes character', async () => {
    const h = fixture(lleech, [[2]], [mastermind], phase12AInteractions); h.player(5).role = 'target'; h.player(4).role = 'mastermind';
    await h.first(); h.state.phase = 'day'; h.state.dayNumber = 1; await h.kill(2, true);
    await h.ctx(6).changeRole(h.player(4), 'target');
    const result = await evaluateWinCondition(h.state, { registry: h.registry, buildContext: p => h.ctx(p.seat) }, { trigger: 'ability', base: baseWinVerdict(h.state, h.registry) });
    expect(result.verdict?.winner).toBe('good');
  });
  it('Ogre receives a Recluse-specific evil notification', async () => {
    const recluse: CharacterPlugin = { id: 'recluse', team: 'outsider', hooks: { onIdentityRegistration: async (_ctx, event) => ({ ...event.truth, alignment: 'evil' }) } };
    const h = fixture(ogre, [[2]], [recluse], phase12AInteractions); h.player(2).role = 'recluse'; await h.first();
    expect(h.player(1).alignment).toBe('evil'); expect(h.received()).toEqual([{ type: 'identity', role: 'ogre', alignment: 'evil' }]);
  });
  it('Spy cannot register good to the Ogre', async () => {
    const spy: CharacterPlugin = { id: 'spy', team: 'minion', hooks: { onIdentityRegistration: async (_ctx, event) => ({ ...event.truth, alignment: 'good' }) } };
    const h = fixture(ogre, [[2]], [spy], phase12AInteractions); h.player(2).role = 'spy'; h.player(2).alignment = 'evil'; await h.first();
    expect(h.player(1).alignment).toBe('evil'); expect(h.received()).toEqual([]);
  });
  it('Pit-Hag-created evil Ogre cannot turn good through its own ability', async () => {
    const pithag = { id: 'pithag', team: 'minion' as const, hooks: {} };
    const h = fixture(ogre, [[2]], [pithag], phase12AInteractions); h.player(1).role = 'target'; h.player(1).alignment = 'evil'; h.player(4).role = 'pithag';
    await h.ctx(4).changeRole(h.player(1), 'ogre'); await h.first(); expect(h.player(1).alignment).toBe('evil');
  });
  it('Philosopher gaining Bounty Hunter can create and notify an evil Townsfolk', async () => {
    const h = fixture(bountyHunter, [[2]], [{ id: 'philosopher', team: 'townsfolk', hooks: {} }], phase12AInteractions); h.player(1).role = 'philosopher';
    await bountyHunter.hooks.onSetup!(h.ctx().borrow('bountyhunter', ['philosopherAbility']));
    expect(h.player(2).alignment).toBe('evil'); expect(h.received(2)).toEqual([{ type: 'identity', role: 'target', alignment: 'evil' }]);
  });
});
