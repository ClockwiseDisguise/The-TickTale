import { describe, expect, it } from 'vitest';
import { createGameEngine, type CharacterPlugin, type DecisionRequest, type GameId, type PluginContext } from '@ticktale/core';
import { makeRegistry } from '../../core/test/night-test-kit.js';
import { plagueDoctor } from '../src/outsiders/plague-doctor.js';
import { boffin } from '../src/minions/boffin.js';
import { pixie } from '../src/townsfolk/pixie.js';
import { hermit } from '../src/outsiders/hermit.js';
import { hatter } from '../src/outsiders/hatter.js';
import { poisoner } from '../src/minions/poisoner.js';

const st = { kind: 'storyteller' as const };
const idle = (id: string, team: CharacterPlugin['team'] = 'townsfolk'): CharacterPlugin => ({ id, team, hooks: {} });

async function fixture(role: CharacterPlugin, options: {
  extras?: CharacterPlugin[];
  seats?: string[];
  decide?: (q: Record<string, any>, req: DecisionRequest<unknown>) => unknown;
  driver?: (ctx: PluginContext) => Promise<void>;
  onNightProgress?: Parameters<typeof createGameEngine>[0]['onNightProgress'];
} = {}) {
  let control!: PluginContext;
  const requests: DecisionRequest<unknown>[] = [];
  const driver: CharacterPlugin = { id: 'driver', team: 'townsfolk', firstNightOrder: 1, order: 1,
    hooks: { onSetup: async ctx => { control = ctx; }, onFirstNight: options.driver, onNight: options.driver } };
  const plugins = [idle('villager'), idle('other'), idle('minion', 'minion'), idle('demon', 'demon'), driver, role, ...(options.extras ?? [])];
  const registry = makeRegistry(plugins);
  const engine = createGameEngine({ registry, random: { next: () => 0, int: min => min, pick: a => a[0]!, shuffle: a => a },
    onNightProgress: options.onNightProgress,
    gateway: { closed: false, open: req => {
      requests.push(req as DecisionRequest<unknown>);
      const q = req.question as Record<string, any>;
      let value = options.decide?.(q, req as DecisionRequest<unknown>);
      if (value === undefined) {
        if (q.type === 'chooseRole') value = q.candidates[0];
        else if (q.type === 'choosePlayer') value = q.candidates.slice(0, q.count?.min ?? 1);
        else if (q.type === 'freeform' && q.form?.type === 'confirmation') value = { confirmed: true };
        else if (q.type === 'freeform' && q.form?.type === 'informationPlan') {
          const plan = q.form.plan;
          value = { planId: plan.id, revision: plan.revision, optionId: plan.options[0].id };
        }
        else if (q.type === 'freeform') value = true;
        else throw new Error(`Unexpected decision ${JSON.stringify(q)}`);
      }
      return Promise.resolve(req.parse(value));
    }, answer() {}, abandon() {}, close() {}, pending: () => [] },
  });
  const seats = [...(options.seats ?? [role.id, 'driver', 'villager', role.team === 'minion' ? 'other' : 'minion', 'demon'])];
  if (role.team === 'outsider') seats.push('other');
  await engine.start({ gameId: 'batch1c' as GameId, script: { roles: [...new Set(plugins.map(p => p.id))], minPlayers: 5, maxPlayers: 15 },
    seats: seats.map((r, i) => ({ seat: i + 1, role: r })), outsiderChoices: new Map(seats.flatMap((r, i) => r === 'hermit' ? [[i + 1, 0] as const] : [])), options: { spectatorVisibility: 'public' } });
  const next = async () => { await engine.dispatch({ type: 'enterDay', actor: st }); await engine.dispatch({ type: 'endDay', actor: st }); await engine.dispatch({ type: 'enterNight', actor: st }); };
  const messages = (seat: number) => engine.state.journal.entries.flatMap(e => e.audience.kind === 'seat' && e.audience.seat === seat && e.event.type === 'information.received' ? [e.event.actualMessage] : []);
  return { engine, control: () => control, requests, next, messages };
}

describe('Plague Doctor actual storyteller carrier', () => {
  it('can grant an in-play Poisoner to seat 0, runs its real choices, and preserves it after death', async () => {
    const h = await fixture(plagueDoctor, { extras: [poisoner], seats: ['plaguedoctor', 'driver', 'villager', 'poisoner', 'demon'],
      decide: q => q.type === 'chooseRole' ? q.candidates.find((p: any) => p.id === 'poisoner') : q.type === 'choosePlayer' ? [{ seat: 3, alive: true }] : undefined });
    await h.control().kill({ seat: 1, alive: true });
    expect(h.engine.state.grantedAbilities).toEqual([expect.objectContaining({ seat: 0, role: 'poisoner', impairmentMode: 'none', persistAfterGranterDeath: true })]);
    await h.next();
    expect(h.engine.state.players.find(p => p.seat === 3)?.status.effects.some(e => e.kind === 'poisoned' && e.state === 'active')).toBe(true);
    expect(h.requests.some(r => r.kind === 'storyteller' && (r.question as any).type === 'choosePlayer')).toBe(true);
    expect(h.engine.state.nightAwakened).not.toContain(0);
    expect(h.engine.state.players).toHaveLength(6);
  });

  it.each(['drunk', 'poisoned'] as const)('does not trigger on a %s death', async kind => {
    const h = await fixture(plagueDoctor, { extras: [idle('gift', 'minion')] });
    await h.control().update(d => { d.effects.create({ target: 1, kind }); });
    await h.control().kill({ seat: 1, alive: true });
    expect(h.engine.state.grantedAbilities ?? []).toEqual([]);
  });

  it.each(['fearmonger', 'goblin', 'scarlet-woman', 'spy'])('transfers %s to a Minion and informs that Minion', async ability => {
    const h = await fixture(plagueDoctor, { extras: [idle(ability, 'minion')], decide: q => q.type === 'chooseRole' ? q.candidates.find((p: any) => p.id === ability) : undefined });
    await h.control().kill({ seat: 1, alive: true });
    expect(h.engine.state.grantedAbilities).toEqual([expect.objectContaining({ seat: 4, role: ability, impairmentMode: 'owner', persistAfterGranterDeath: true })]);
    expect(h.engine.state.players[3]?.role).toBe('minion');
    expect(h.messages(4).filter(message => message.type !== 'identity')).toEqual([{ type: 'abilityGrant', role: ability, direction: 'received' }]);
    const grants = h.engine.state.journal.entries.filter(e => e.event.type === 'information.received' && e.event.actualMessage.type === 'abilityGrant');
    expect(grants.map(e => e.audience)).toEqual([{ kind: 'seat', seat: 4 }]);
    expect(grants[0]?.event).not.toHaveProperty('displayRole');
    expect(grants[0]).not.toHaveProperty('actorSeat');
  });
});

describe('Boffin independent ability', () => {
  it('selects the recipient and gift together when two Demons live', async () => {
    const h = await fixture(boffin, { extras: [idle('gift'), idle('second', 'demon')],
      decide: q => q.form?.type === 'playerRole' ? {seats:[4], role:'gift'} : undefined });
    await h.control().changeRole({ seat: 1, alive: true }, 'minion');
    await h.control().changeRole({ seat: 4, alive: true }, 'second');
    await h.control().changeRole({ seat: 1, alive: true }, 'boffin');
    expect(h.engine.state.grantedAbilities).toMatchObject([{seat:4, role:'gift'}]);
  });
  it('ignores Demon poisoning, follows Boffin poisoning, and cleans lasting effects on Boffin death', async () => {
    const observations: boolean[] = [];
    const gift: CharacterPlugin = { id: 'gift', team: 'townsfolk', firstNightOrder: 150, order: 150, hooks: {
      onFirstNight: async ctx => { observations.push(ctx.ability.impaired ?? false); await ctx.update(d => { d.state.effect = d.effects.create({ target: 3, kind: 'drunk', key: 'gift' }); }); },
      onNight: async ctx => { observations.push(ctx.ability.impaired ?? false); },
      onAbilityLost: async ctx => { await ctx.update(d => { d.effects.end(d.state.effect as import('@ticktale/core').EffectId); }); },
    } };
    const h = await fixture(boffin, { extras: [gift], decide: q => q.type === 'chooseRole' ? q.candidates.find((p: any) => p.id === 'gift') : undefined,
      driver: async ctx => { if (ctx.clock.nightNumber === 1) await ctx.update(d => { d.effects.create({ target: 5, kind: 'poisoned' }); }); } });
    expect(observations).toEqual([false]);
    await h.control().update(d => { d.effects.create({ target: 1, kind: 'poisoned' }); });
    await h.next();
    expect(observations).toEqual([false, true]);
    await h.control().kill({ seat: 1, alive: true });
    expect(h.engine.state.grantedAbilities ?? []).toEqual([]);
    expect(h.engine.state.players[2]!.status.effects.some(e => e.source.key === 'gift' && e.state === 'active')).toBe(false);
    expect(h.messages(1)).toContainEqual({ type: 'abilityGrant', role: 'gift', direction: 'given' });
    expect(h.messages(5)).toContainEqual({ type: 'abilityGrant', role: 'gift', direction: 'received' });
  });

  it('transfers to a newly created Demon and revokes an old living carrier', async () => {
    const h = await fixture(boffin, { extras: [idle('gift')], decide: q => q.type === 'chooseRole' ? q.candidates.find((p: any) => p.id === 'gift') : undefined });
    await h.control().changeRole({ seat: 5, alive: true }, 'villager');
    await h.control().changeRole({ seat: 4, alive: true }, 'demon');
    expect(h.engine.state.grantedAbilities).toEqual([expect.objectContaining({ seat: 4, role: 'gift' })]);
    await h.control().changeRole({ seat: 1, alive: true }, 'villager');
    expect(h.engine.state.grantedAbilities ?? []).toEqual([]);
  });

  it('excludes the forbidden good abilities and does not recurse through its own Alchemist chain', async () => {
    const h = await fixture(boffin, { extras: ['drunk', 'heretic', 'ogre', 'politician', 'hermit'].map(r => idle(r, 'outsider')).concat([idle('gift')]), decide: q => {
      if (q.type === 'chooseRole') { expect(q.candidates.map((p: any) => p.id)).not.toEqual(expect.arrayContaining(['drunk', 'heretic', 'ogre', 'politician'])); expect(q.candidates.map((p:any)=>p.id)).not.toContain('hermit'); return q.candidates.find((p: any) => p.id === 'gift'); }
    } });
    expect(h.engine.state.grantedAbilities?.[0]?.role).toBe('gift');
  });
});

describe('Pixie adjudicated madness', () => {
  it('secretly grants the original Townsfolk after the marked player changes role and dies', async () => {
    const ran: number[] = [];
    const marked: CharacterPlugin = { id: 'marked', team: 'townsfolk', firstNightOrder: 30, hooks: { onFirstNight: async ctx => { ran.push(ctx.self.seat); } } };
    const h = await fixture(pixie, { extras: [marked], seats: ['pixie', 'driver', 'marked', 'minion', 'demon'], decide: q => {
      if (q.type === 'freeform' && q.form?.type === 'informationPlan') {
        const plan = q.form.plan;
        return { planId: plan.id, revision: plan.revision, optionId: plan.options.find((option: any) => option.message.role === 'marked').id };
      }
    } });
    await h.engine.dispatch({ type: 'enterDay', actor: st });
    await h.engine.dispatch({ type: 'judgeMadness', actor: st, target: 1, evidence: '我持续假扮被告知的镇民', intentId: 'pixie-1' });
    await h.control().changeRole({ seat: 3, alive: true }, 'other');
    await h.control().kill({ seat: 3, alive: true });
    expect(h.engine.state.players[0]?.role).toBe('pixie');
    expect(h.engine.state.grantedAbilities).toContainEqual(expect.objectContaining({ seat: 1, role: 'marked', hiddenFromOwner: true }));
    expect(h.messages(1).filter(m => m.type !== 'identity')).toEqual([{ type: 'roleInPlay', role: 'marked' }]);
    await h.engine.dispatch({ type: 'endDay', actor: st }); await h.engine.dispatch({ type: 'enterNight', actor: st });
    expect(ran).toEqual([3, 1]);
  });

  it('does not gain a real ability without sufficient madness or while poisoned at death', async () => {
    const h = await fixture(pixie, { extras: [idle('marked')], seats: ['pixie', 'driver', 'marked', 'minion', 'demon'], decide: q => {
      if (q.type === 'freeform' && q.form?.type === 'informationPlan') {
        const plan = q.form.plan;
        return { planId: plan.id, revision: plan.revision, optionId: plan.options.find((option: any) => option.message.role === 'marked').id };
      }
      return q.type === 'freeform' ? false : undefined;
    } });
    await h.control().kill({ seat: 3, alive: true });
    expect(h.engine.state.grantedAbilities ?? []).toEqual([]);
  });
});

describe('Hermit composable Outsiders', () => {
  it.each(['day', 'night'] as const)('does not schedule Hatter choices for a living Hermit, but triggers them after a %s death', async deathPhase => {
    const scheduled: string[] = [];
    const h = await fixture(hermit, { extras: [hatter],
      onNightProgress: progress => { if (progress.state === 'queued') scheduled.push(progress.roleId); },
      decide: q => q.type === 'chooseRole' ? null : undefined,
    });
    expect(h.engine.state.players[0]?.alive).toBe(true);
    expect(scheduled).not.toContain('hatter');
    await h.next();
    expect(scheduled).not.toContain('hatter');
    if (deathPhase === 'day') await h.engine.dispatch({ type: 'enterDay', actor: st });
    const beforeDeath = h.requests.length;
    await h.control().kill({ seat: 1, alive: true });
    expect(h.engine.state.players[0]?.alive).toBe(false);
    if (deathPhase === 'day') {
      expect(h.requests).toHaveLength(beforeDeath);
      await h.engine.dispatch({ type: 'endDay', actor: st });
      await h.engine.dispatch({ type: 'enterNight', actor: st });
      expect(scheduled).toContain('hatter');
    }
    expect(h.requests.slice(beforeDeath).filter(request => (request.question as { type?: string }).type === 'chooseRole')
      .map(request => request.ownerSeat)).toEqual([4, 5]);
  });

  it('grants every script Outsider with independent state and keeps only after-death abilities', async () => {
    const seen: number[] = [];
    const a: CharacterPlugin = { id: 'a-outsider', team: 'outsider', firstNightOrder: 40, hooks: { onFirstNight: async ctx => { await ctx.update(d => { d.state.uses = 1; }); seen.push(ctx.state.uses as number); } } };
    const b: CharacterPlugin = { id: 'recluse', team: 'outsider', firstNightOrder: 42, hooks: { onFirstNight: async ctx => { await ctx.update(d => { d.state.uses = 9; }); seen.push(ctx.state.uses as number); } } };
    const h = await fixture(hermit, { extras: [a, b] });
    expect(seen).toEqual([1, 9]);
    expect(h.engine.state.grantedAbilities?.map(g => g.role)).toEqual(['a-outsider', 'recluse']);
    await h.control().kill({ seat: 1, alive: true });
    expect(h.engine.state.grantedAbilities?.filter(g => g.persistAfterOwnerDeath).map(g => g.role)).toEqual(['recluse']);
    expect(hermit.setup?.outsiderDelta).toEqual([0, -1]);
  });

  it('a Drunk disguise does not impair the other Outsider abilities', async () => {
    const impaired: boolean[] = [];
    const a: CharacterPlugin = { id: 'a-outsider', team: 'outsider', firstNightOrder: 40, hooks: { onFirstNight: async ctx => { impaired.push(ctx.ability.impaired ?? false); } } };
    const h = await fixture(hermit, { extras: [idle('drunk', 'outsider'), a, idle('disguise')], decide: q => q.type === 'chooseRole' ? q.candidates.find((p: any) => p.id === 'disguise') : undefined });
    expect(impaired).toEqual([false]);
    expect(h.engine.state.grantedAbilities).toContainEqual(expect.objectContaining({ seat: 1, role: 'disguise', mode: 'simulated', hiddenFromOwner: true }));
    expect(h.engine.state.players[0]?.status.effects.filter(e => e.kind === 'drunk' && e.state === 'active')).toEqual([]);
  });
});
