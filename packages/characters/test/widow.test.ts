import { describe, expect, it } from 'vitest';
import type { EffectId, NightContext } from '@ticktale/core';
import { vigormortis } from '../src/demons/vigormortis.js';
import { widow } from '../src/minions/widow.js';
import { visitRolesFixture } from './visit-roles-fixture.js';

async function fixture(answers: readonly unknown[] = [{ confirmed: true }, [2], [2]]) {
  const h = visitRolesFixture(widow, answers);
  h.state.players[0]!.alignment = 'evil';
  return h;
}

const calls = (h: Awaited<ReturnType<typeof fixture>>) => h.receipts().filter(entry => entry.event.type === 'information.received' && entry.event.actualMessage.type === 'roleInPlay');

describe('Widow', () => {
  it('shows the grimoire once, poisons the chosen player across nights and privately informs exactly one good player', async () => {
    const h = await fixture(); await h.run(); expect(h.state.nightAwakened).toEqual([1]); await h.run();
    expect(h.questions.filter(q => (q as { form?: { type: string } }).form?.type === 'grimoire')).toHaveLength(1);
    expect(h.context().players.find(p => p.seat === 2)?.status.poisoned).toBe(true);
    expect(h.received()).toEqual([{ type: 'roleInPlay', role: 'widow' }]);
    expect(calls(h)[0]).toMatchObject({ audience: { kind: 'seat', seat: 2 }, event: { channel: 'ability' } });
    expect(calls(h)[0]?.event).not.toHaveProperty('displayRole');
    expect(h.state.nightAwakened).toEqual([]);
  });

  it('self poison remains anchored and prevents the good-player call', async () => {
    const h = await fixture([{ confirmed: true }, [1]]); await h.run(); await h.run();
    expect(h.context().self.status.poisoned).toBe(true); expect(calls(h)).toEqual([]);
  });

  it.each(['drunk', 'poisoned'] as const)('suspends and restores poison while the source is %s', async kind => {
    const h = await fixture(); await h.run(); let effect!: EffectId;
    const other = h.host.factory.buildContext(h.state.players[3]!);
    await other.update(d => { effect = d.effects.create({ target: 1, kind }); });
    expect(h.context().players.find(p => p.seat === 2)?.status.poisoned).toBe(false);
    await other.update(d => { d.effects.end(effect); });
    expect(h.context().players.find(p => p.seat === 2)?.status.poisoned).toBe(true);
    expect(calls(h)).toHaveLength(1);
  });

  it.each(['drunk', 'poisoned'] as const)('an initially %s Widow acts once with an editable grimoire but causes no real effects', async kind => {
    const h = await fixture([]); await h.afflict(1, kind);
    const rows = h.context().players.map(p => ({ seat: p.seat, role: p.role, alignment: p.alignment, alive: p.alive,
      drunk: p.status.drunk, poisoned: p.status.poisoned, perceivedRole: null, deadVoteAvailable: true }));
    // Reuse the real decision gateway with explicit edited rows rather than a fake ability context.
    const script = await import('@ticktale/core/testing');
    const gateway = script.createStubDecisionGateway([{ confirmed: true, players: rows }, [2]], { autoConfirm: true });
    const create = await import('../../core/test/production-test-host.js');
    const host = create.createTestHost(h.state, h.registry, gateway);
    const ctx = () => host.factory.buildNightContext({ owner: h.state.players[0]!, role: 'widow', nightNumber: 1,
      night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} } });
    await h.plugin.hooks.onFirstNight!(ctx());
    await host.factory.buildContext(h.state.players[0]!).update(d => { d.effects.purify(1); });
    await h.plugin.hooks.onFirstNight!(ctx());
    expect(ctx().players.find(p => p.seat === 2)?.status.poisoned).toBe(false); expect(calls(h)).toEqual([]);
  });

  it.each([false, true])('resurrection replaces the old poison with a fresh first night (retained: %s)', async retained => {
    const h = await fixture([{ confirmed: true }, [2], [2], { confirmed: true }, [4], [2]]); await h.run();
    const other = h.host.factory.buildContext(h.state.players[3]!);
    if (retained) await other.retainAbility({ seat: 1, alive: true }, ['minion']);
    await other.kill({ seat: 1, alive: true });
    expect(h.context().players.find(p => p.seat === 2)?.status.poisoned).toBe(retained);
    await other.revive({ seat: 1, alive: false });
    expect(h.context().players.find(p => p.seat === 2)?.status.poisoned).toBe(false);
    await h.run();
    expect(h.context().players.find(p => p.seat === 4)?.status.poisoned).toBe(true); expect(calls(h)).toHaveLength(2);
  });

  it('role loss ends poison and reacquiring Widow has a fresh first night', async () => {
    const h = await fixture([{ confirmed: true }, [2], [2], { confirmed: true }, [4], [2]]); await h.run();
    await h.context().changeRole({ seat: 1, alive: true }, 'monk');
    expect(h.context().players.find(p => p.seat === 2)?.status.poisoned).toBe(false);
    await h.context().changeRole({ seat: 1, alive: true }, 'widow'); await h.run();
    expect(h.context().players.find(p => p.seat === 4)?.status.poisoned).toBe(true);
  });

  it('a Widow first created during the game acts on their first night', async () => {
    const h = await fixture(); h.state.dayNumber = 3; await h.run(); await h.run(); expect(calls(h)).toHaveLength(1);
  });

  it('a borrowed Widow uses its own first night and private state', async () => {
    const h = await fixture(); h.state.players[0]!.role = 'monk'; h.state.dayNumber = 3;
    const grant = await h.context().grantAbility!({ role: 'widow', statePath: ['gained'] });
    const ctx = Object.assign(h.host.factory.buildGrantedContext!(grant), { nightNumber: 4 }) as NightContext;
    await h.plugin.hooks.onFirstNight!(ctx); await h.plugin.hooks.onFirstNight!(ctx);
    expect(ctx.players.find(p => p.seat === 2)?.status.poisoned).toBe(true); expect(calls(h)).toHaveLength(1);
  });

  it('a simulated Widow may act but never poisons or informs a third party', async () => {
    const rows = ['widow', 'monk', 'imp', 'poisoner', 'spy'].map((role, index) => ({ seat: index + 1, role,
      alignment: index === 1 ? 'good' : 'evil', alive: true, drunk: false, poisoned: false, perceivedRole: null, deadVoteAvailable: true }));
    const h = await fixture([{ confirmed: true, players: rows }, [2]]);
    const ctx = Object.assign(h.context().simulate('widow', ['falseWidow']), { nightNumber: 1 }) as NightContext;
    await h.plugin.hooks.onFirstNight!(ctx);
    expect(ctx.players.find(p => p.seat === 2)?.status.poisoned).toBe(false); expect(calls(h)).toEqual([]);
  });

  it('does not ask a dead or inactive source to act', async () => {
    const h = await fixture([]); h.state.players[0]!.alive = false;
    await h.plugin.hooks.onFirstNight!(h.nightContext()); h.state.players[0]!.alive = true;
    const ctx = h.nightContext(); await h.plugin.hooks.onFirstNight!({ ...ctx, ability: { ...ctx.ability, active: false } });
    expect(h.questions).toEqual([]);
  });

  it('a source killed before its first-night slot never sees the grimoire or makes a call', async () => {
    const h = await fixture([]);
    h.registry.register({ id: 'killer', team: 'demon', firstNightOrder: 60, hooks: {
      onFirstNight: async ctx => { await ctx.kill({ seat: 1, alive: true }); },
    } });
    h.state.players[2]!.role = 'killer'; await h.run();
    expect(h.questions).toEqual([]); expect(calls(h)).toEqual([]);
  });

  it('a source killed as its poison takes effect cannot leave poison or send a call', async () => {
    const h = await fixture([{ confirmed: true }, [2]]);
    h.registry.register({ id: 'observer', team: 'townsfolk', hooks: { onStatusChanged: async (ctx, event) => {
      if (event.player.seat === 2 && event.after.poisoned) await ctx.kill({ seat: 1, alive: true });
    } } });
    h.state.players[3]!.role = 'observer'; await h.run();
    expect(h.context().players.find(p => p.seat === 2)?.status.poisoned).toBe(false); expect(calls(h)).toEqual([]);
  });

  it('亡骨魔杀死寡妇后保留首夜的毒，和邻座毒分别随来源醉毒暂停、恢复', async () => {
    const h = await fixture([{ confirmed: true }, [2], [2], [1], [5]]);
    h.registry.register(vigormortis);
    h.state.players[2]!.role = 'vigormortis';
    Object.assign(h.state.players[4]!, { role: 'chef', alignment: 'good' });
    const poisoned = () => h.context().players.filter(p => p.status.poisoned).map(p => p.seat);
    await h.run();
    expect(poisoned()).toEqual([2]);
    await h.run();
    expect(h.context().self.alive).toBe(false);
    expect(h.context().ability.active).toBe(true);
    expect(poisoned()).toEqual([2, 5]);
    expect(h.state.journal.entries.some(({ event }) => event.type === 'status.changed' && event.seat === 2 && !event.after.poisoned)).toBe(false);

    const other = h.host.factory.buildContext(h.state.players[3]!);
    for (const seat of [1, 3]) {
      let effect!: EffectId;
      await other.update(d => { effect = d.effects.create({ target: seat, kind: 'drunk' }); });
      expect(poisoned()).toEqual(seat === 1 ? [5] : []);
      await other.update(d => { d.effects.end(effect); });
      expect(poisoned()).toEqual([2, 5]);
    }
    expect(calls(h)).toHaveLength(1);
    await other.kill({ seat: 3, alive: true });
    expect(poisoned()).toEqual([]);
  });

  it('creating Widow after its first-night slot still gives its first action that night', async () => {
    const h = await fixture(); h.state.dayNumber = 3; h.state.players[0]!.role = 'monk';
    h.registry.register({ id: 'creator', team: 'townsfolk', order: 90, hooks: {
      onNight: async ctx => { await ctx.changeRole({ seat: 1, alive: true }, 'widow'); },
    } });
    h.state.players[3]!.role = 'creator'; await h.run();
    expect(h.context().players.find(p => p.seat === 2)?.status.poisoned).toBe(true); expect(calls(h)).toHaveLength(1);
  });
  it('rejects an evil recipient instead of leaking a call to the evil team', async () => {
    const h = await fixture([{ confirmed: true }, [2], [3]]); await expect(h.run()).rejects.toThrow(); expect(calls(h)).toEqual([]);
  });
});
