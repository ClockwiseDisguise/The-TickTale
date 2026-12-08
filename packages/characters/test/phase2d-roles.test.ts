import { describe, expect, it } from 'vitest';
import { villageIdiot } from '../src/townsfolk/village-idiot.js';
import { lordOfTyphon } from '../src/demons/lord-of-typhon.js';
import { phase1aFixture as fixture } from './phase1a-fixture.js';
import { phase12DInteractions } from '../src/interactions/phase12-d.js';
import { pitHag } from '../src/minions/pit-hag.js';

describe('Village Idiot', () => {
  it('one sober copy learns its chosen player’s alignment', async () => {
    const h = fixture(villageIdiot, [[4]]); await villageIdiot.hooks.onSetup!(h.ctx()); await h.first();
    expect(h.status(1).drunk).toBe(false); expect(h.received()).toEqual([{ type: 'villageIdiotAlignment', player: { seat: 4 }, alignment: 'evil' }]);
  });
  it('multiple copies have exactly one persistent drunk unaffected by another copy’s death', async () => {
    const h = fixture(villageIdiot, [[2]]); h.player(2).role = 'villageidiot'; h.player(3).role = 'villageidiot';
    await villageIdiot.hooks.onSetup!(h.ctx()); await villageIdiot.hooks.onSetup!(h.ctx(2)); await villageIdiot.hooks.onSetup!(h.ctx(3));
    expect([1, 2, 3].filter(s => h.status(s).drunk)).toEqual([2]);
    await h.kill(1); expect(h.status(2).drunk).toBe(true);
    await h.ctx(2).changeRole(h.player(2), 'other'); expect(h.status(2).drunk).toBe(false);
  });
  it('a poisoned copy may learn the wrong alignment for the same target', async () => {
    const h = fixture(villageIdiot, [[4], { type: 'villageIdiotAlignment', player: { seat: 4 }, alignment: 'good' }]);
    await h.afflict(1, 'poisoned'); await h.first(); expect(h.received()).toEqual([{ type: 'villageIdiotAlignment', player: { seat: 4 }, alignment: 'good' }]);
  });
  it('simulated setup cannot create the permanent drunkenness', async () => {
    const h = fixture(villageIdiot, [[2]]); h.player(2).role = 'villageidiot';
    await villageIdiot.hooks.onSetup!(h.bound('simulated')); expect(h.status(2).drunk).toBe(false);
  });
  it('Pit-Hag can create a spare copy and reconsider the single drunk', async () => {
    const h = fixture(villageIdiot, [[2], { id: 'villageidiot', team: 'townsfolk', name: '村夫' }, [2]], [pitHag], phase12DInteractions);
    h.player(4).role = 'pithag';
    await pitHag.hooks.onNight!(h.night(4, 2)); expect(h.player(2).role).toBe('villageidiot'); expect(h.status(2).drunk).toBe(true);
  });
});
describe('Lord of Typhon', () => {
  it('kills through its demon ability but never while poisoned', async () => {
    const h = fixture(lordOfTyphon, [[2], [3]]); await lordOfTyphon.hooks.onNight!(h.night(1, 2)); expect(h.player(2).alive).toBe(false);
    await h.afflict(1, 'poisoned'); await lordOfTyphon.hooks.onNight!(h.night(1, 3)); expect(h.player(3).alive).toBe(true);
  });
});
