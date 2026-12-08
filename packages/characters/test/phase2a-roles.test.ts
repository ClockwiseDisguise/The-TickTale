import { describe, expect, it } from 'vitest';
import { lycanthrope } from '../src/townsfolk/lycanthrope.js';
import { preacher } from '../src/townsfolk/preacher.js';
import { phase1aFixture as fixture } from './phase1a-fixture.js';

describe('Lycanthrope', () => {
  it('Faux Paw registers evil without changing true alignment, but not while source is poisoned', async () => {
    const h = fixture(lycanthrope, [[2]]); await lycanthrope.hooks.onSetup!(h.ctx());
    expect((await h.ctx(3).registration.identity(h.player(2), 'alignment', 'selectedRole')).alignment).toBe('evil');
    expect(h.player(2).alignment).toBe('good'); const effect = await h.afflict(1, 'poisoned');
    expect((await h.ctx(3).registration.identity(h.player(2), 'alignment', 'selectedRole')).alignment).toBe('good');
    await h.end(effect); expect((await h.ctx(3).registration.identity(h.player(2), 'alignment', 'selectedRole')).alignment).toBe('evil');
  });
  it('successful good death blocks only Demon deaths that same night', async () => {
    const h = fixture(lycanthrope, [[2], [3]]); await lycanthrope.hooks.onSetup!(h.ctx()); h.state.dayNumber = 1;
    await lycanthrope.hooks.onNight!(h.night(1, 2)); expect(h.player(3).alive).toBe(false);
    await h.night(5, 2).kill(h.player(6)); expect(h.player(6).alive).toBe(true);
    await h.ctx(4).kill(h.player(2)); expect(h.player(2).alive).toBe(false);
    h.state.dayNumber = 2; await h.night(5, 3).kill(h.player(6)); expect(h.player(6).alive).toBe(false);
  });
  it('cannot kill its Faux Paw and does not block the Demon after a protected good target', async () => {
    const protectedRole = { id: 'protected', team: 'townsfolk' as const, hooks: { passive: { deathImmunity: (_ctx: unknown, intent: { target: { seat: number } }) => intent.target.seat === 3 } } };
    const h = fixture(lycanthrope, [[2], [2], [3]], [protectedRole]); h.player(3).role = 'protected'; await lycanthrope.hooks.onSetup!(h.ctx()); h.state.dayNumber = 1;
    await lycanthrope.hooks.onNight!(h.night(1, 2)); expect(h.player(2).alive).toBe(true);
    await lycanthrope.hooks.onNight!(h.night(1, 2)); expect(h.player(3).alive).toBe(true);
    await h.night(5, 2).kill(h.player(6)); expect(h.player(6).alive).toBe(false);
  });
  it('simulated borrowed ability never kills or overrides alignment', async () => {
    const h = fixture(lycanthrope, [[2], [3]]); await lycanthrope.hooks.onSetup!(h.bound('simulated'));
    await lycanthrope.hooks.onNight!(h.bound('simulated', 2)); expect(h.player(3).alive).toBe(true);
    expect((await h.ctx(3).registration.identity(h.player(2), 'alignment', 'selectedRole')).alignment).toBe('good');
  });
});

describe('Preacher', () => {
  it('disables a Minion without poisoning and privately tells only the target', async () => {
    const h = fixture(preacher, [[4]]); await h.first(); expect(h.ctx(4).ability.active).toBe(false);
    expect(h.status(4).poisoned).toBe(false); expect(h.received(4)).toEqual([{ type: 'preacherChosen' }]); expect(h.received()).toEqual([]);
  });
  it('source poison temporarily restores targets and source death/role loss permanently ends the effect', async () => {
    const h = fixture(preacher, [[4]]); await h.first(); const effect = await h.afflict(1, 'poisoned');
    expect(h.ctx(4).ability.active).toBe(true); await h.end(effect); expect(h.ctx(4).ability.active).toBe(false);
    await h.ctx().changeRole(h.player(1), 'target'); expect(h.ctx(4).ability.active).toBe(true);
  });
  it('a poisoned choice cannot take effect after recovery', async () => {
    const h = fixture(preacher, [[4]]); const effect = await h.afflict(1, 'poisoned'); await h.first(); await h.end(effect);
    expect(h.ctx(4).ability.active).toBe(true); expect(h.received(4)).toEqual([]);
  });
  it('does not preach a Spy registered as a Townsfolk', async () => {
    const spy: import('@ticktale/core').CharacterPlugin = { id: 'spy', team: 'minion', hooks: { onIdentityRegistration: async (_ctx, event) => ({ ...event.truth, role: 'target', team: 'townsfolk' }) } };
    const h = fixture(preacher, [[4]], [spy]); h.player(4).role = 'spy'; await h.first();
    expect(h.ctx(4).ability.active).toBe(true); expect(h.received(4)).toEqual([]);
  });
  it('a healthy borrowed Preacher disables a Minion, but simulation does not', async () => {
    const h = fixture(preacher, [[4], [4]]); await preacher.hooks.onNight!(h.bound('simulated', 2)); expect(h.ctx(4).ability.active).toBe(true);
    await preacher.hooks.onNight!(h.bound('actual', 2)); expect(h.ctx(4).ability.active).toBe(false);
  });
});
