import { describe, expect, it } from 'vitest';
import { snitch } from '../src/outsiders/snitch.js';
import { vortox } from '../src/demons/vortox.js';
import { visitRolesFixture } from './visit-roles-fixture.js';

const first = ['chef', 'empath', 'saint'];
const second = ['empath', 'saint', 'chef'];

describe('Snitch', () => {
  it.each([0, 1, 2])('only offers the %i remaining bluffs to each minion once', async count => {
    const remaining = first.slice(0, count);
    const h = visitRolesFixture(snitch, count ? [[remaining, remaining]] : []);
    const small = () => {
      const ctx = h.nightContext();
      return { ...ctx, scriptRoles: ctx.scriptRoles.filter(r => !first.slice(count).includes(r.id)) };
    };
    await snitch.hooks.onFirstNight!(small());
    await snitch.hooks.onFirstNight!(small());
    expect(h.questions).toHaveLength(count ? 1 : 0);
    expect(h.received()).toEqual(count ? [4, 5].map(() => ({ type: 'demonBluffs', bluffs: remaining })) : []);
  });

  it('gives each Minion three distinct not-in-play good bluffs only once', async () => {
    const h = visitRolesFixture(snitch, [[first, second]]);
    await h.run(); await h.run();
    expect(h.questions).toHaveLength(1);
    expect(h.questions[0]).toMatchObject({ form: { type: 'bluffs', recipients: [4, 5], count: 3 } });
    expect(h.received()).toEqual([{ type: 'demonBluffs', bluffs: first }, { type: 'demonBluffs', bluffs: second }]);
    expect(h.receipts().map(entry => entry.audience)).toEqual([{ kind: 'seat', seat: 4 }, { kind: 'seat', seat: 5 }]);
    expect(h.receipts().every(entry => entry.event.type === 'information.received' && entry.event.channel === 'ability')).toBe(true);
    expect(h.state.nightAwakened).toEqual([]);
  });

  it('allows each Minion a different set of three bluffs', async () => {
    const h = visitRolesFixture(snitch, [[first, ['chef', 'empath', 'extra-good']]]);
    h.registry.register({ id: 'extra-good', team: 'townsfolk', hooks: {} });
    await h.run();
    expect(h.received().at(-1)).toEqual({ type: 'demonBluffs', bluffs: ['chef', 'empath', 'extra-good'] });
  });

  it.each([['monk', 'empath', 'saint'], ['chef', 'chef', 'saint'], ['chef', 'empath'], ['chef', 'empath', 'imp'], ['chef', 'empath', 'unknown']].map(bluffs => ({ bluffs })))('rejects invalid bluffs $bluffs', async ({ bluffs }) => {
    const h = visitRolesFixture(snitch, [[bluffs, second]]);
    await expect(h.run()).rejects.toThrow(); expect(h.received()).toEqual([]);
  });

  it.each(['drunk', 'poisoned'] as const)('sends no bluffs when Snitch is %s and does not defer them until recovery', async kind => {
    const h = visitRolesFixture(snitch, []); await h.afflict(1, kind);
    await h.run();
    await h.context().update(draft => { draft.effects.purify(1); });
    await h.run(); expect(h.received()).toEqual([]);
  });

  it('Minion impairment does not remove the setup cognition', async () => {
    const h = visitRolesFixture(snitch, [[first, second]]); await h.afflict(4, 'poisoned');
    await h.run(); expect(h.received()).toHaveLength(2);
  });

  it('new Snitch created on the fourth night gives every Minion fresh bluffs', async () => {
    const h = visitRolesFixture(snitch, [[first, second]]); h.state.dayNumber = 3;
    await h.run(); expect(h.received()).toHaveLength(2);
    await h.run(); expect(h.received()).toHaveLength(2);
  });

  it('creates a Snitch after the first-night slot has passed and delivers bluffs that night', async () => {
    const h = visitRolesFixture(snitch, [[first, second]]); h.state.dayNumber = 3;
    h.state.players[0]!.role = 'monk';
    h.registry.register({ id: 'creator', team: 'townsfolk', order: 90, hooks: { onNight: async ctx => { await ctx.changeRole({ seat: 1, alive: true }, 'snitch'); } } });
    h.state.players[1]!.role = 'creator';
    await h.run(); expect(h.received()).toHaveLength(2);
  });

  it('role loss and re-creation grant a fresh Snitch instance', async () => {
    const h = visitRolesFixture(snitch, [[first, second], [first, second]]); await h.run();
    await h.context().changeRole({ seat: 1, alive: true }, 'monk');
    await h.host.factory.buildContext(h.state.players[0]!).changeRole({ seat: 1, alive: true }, 'snitch');
    await h.run(); expect(h.received()).toHaveLength(4);
  });

  it('resurrection restores first-night Snitch information without repeating it every night', async () => {
    const h = visitRolesFixture(snitch, [[first, second], [second, first]]);
    await h.run();
    const other = h.host.factory.buildContext(h.state.players[1]!);
    await other.kill({seat:1,alive:true});
    await other.revive({seat:1,alive:false});
    await h.run();
    await h.run();
    expect(h.received()).toHaveLength(4);
  });

  it('rejects the whole batch on an invalid second group and delivers once per Minion after retry', async () => {
    const h = visitRolesFixture(snitch, [[first, ['monk', 'empath', 'saint']], [first, second]]);
    await expect(h.run()).rejects.toThrow();
    expect(h.received()).toEqual([]);
    await h.run();
    expect(h.received()).toEqual([{ type: 'demonBluffs', bluffs: first }, { type: 'demonBluffs', bluffs: second }]);
  });

  async function borrowedSnitch(answers: readonly unknown[]) {
    const h = visitRolesFixture(snitch, answers);
    h.registry.register({ id: 'philosopher', team: 'townsfolk', hooks: {} });
    h.registry.register(vortox);
    h.state.players[0]!.role = 'philosopher';
    h.state.players[2]!.role = 'vortox';
    const grant = await h.context().grantAbility!({ role: 'snitch', statePath: ['gained'] });
    const context = Object.assign(h.host.factory.buildGrantedContext!(grant), { nightNumber: 1 });
    return { ...h, borrowed: context };
  }

  it('Philosopher Snitch under Vortox gives each Minion a bluff list containing an in-play role', async () => {
    const mixed = ['monk', 'chef', 'empath'];
    const h = await borrowedSnitch([[mixed, mixed]]);
    await snitch.hooks.onFirstNight!(h.borrowed);
    expect(h.received()).toEqual([{ type: 'demonBluffs', bluffs: mixed }, { type: 'demonBluffs', bluffs: mixed }]);
    expect(h.receipts().every(entry => entry.event.type === 'information.received' && entry.event.channel === 'ability')).toBe(true);
    expect(h.state.nightAwakened ?? []).toEqual([]);
    expect(h.context().history.resolutions.at(-1)).toMatchObject({ role: 'snitch', reason: 'vortox', outcome: 'ineffective' });
  });

  it('Philosopher Snitch under Vortox rejects a completely truthful list of absent roles', async () => {
    const h = await borrowedSnitch([[['monk', 'chef', 'empath'], second]]);
    await expect(snitch.hooks.onFirstNight!(h.borrowed)).rejects.toThrow();
    expect(h.received()).toEqual([]);
  });

  it('native Outsider Snitch remains truthful under Vortox', async () => {
    const h = visitRolesFixture(snitch, [[first, second]]);
    h.registry.register(vortox); h.state.players[2]!.role = 'vortox';
    await snitch.hooks.onFirstNight!(h.nightContext());
    expect(h.received()).toEqual([{ type: 'demonBluffs', bluffs: first }, { type: 'demonBluffs', bluffs: second }]);
  });

  it('simulated or impaired borrowed Snitch never informs third parties', async () => {
    for (const mode of ['simulated', 'poisoned']) {
      const h = await borrowedSnitch([]);
      if (mode === 'poisoned') await h.afflict(1, 'poisoned');
      const ctx = mode === 'simulated' ? Object.assign(h.context().simulate('snitch', ['falseSnitch']), { nightNumber: 1 }) : h.borrowed;
      await snitch.hooks.onFirstNight!(ctx);
      expect(h.received()).toEqual([]);
    }
  });
});
