import { describe, expect, it } from 'vitest';
import {
  STORYTELLER_SEAT,
  createGameEngine,
  type CharacterPlugin,
  type CharacterRegistry,
  type DecisionGateway,
  type DecisionRequest,
  type GameEngine,
  type GameId,
  type RandomSource,
} from '../src/index.js';

function makeRegistry(plugins: readonly CharacterPlugin[]): CharacterRegistry {
  const map = new Map(plugins.map(p => [p.id, p]));
  return {
    register: p => { map.set(p.id, p); },
    get: id => map.get(id),
    has: id => map.has(id),
    all: () => [...map.values()],
    byTeam: team => [...map.values()].filter(p => p.team === team),
    byActionValue: first => [...map.values()].filter(p => (first ? p.firstNightOrder : p.order) !== undefined),
  };
}

const fixedRandom: RandomSource = {
  next: () => 0,
  int: min => min,
  shuffle: items => items,
  pick: <T>(items: readonly T[]) => items[0]!,
};

function createRecordingGateway(
  responder: (req: DecisionRequest<unknown>) => unknown,
): { gateway: DecisionGateway; requests: DecisionRequest<unknown>[] } {
  const requests: DecisionRequest<unknown>[] = [];
  const gateway: DecisionGateway = {
    closed: false,
    open<TQuestion, TAnswer>(req: DecisionRequest<TQuestion, TAnswer>): Promise<TAnswer> {
      requests.push(req as DecisionRequest<unknown>);
      const raw = responder(req as DecisionRequest<unknown>);
      return Promise.resolve(req.parse(raw));
    },
    answer: () => {},
    abandon: () => {},
    close: () => {},
    pending: () => [],
  };
  return { gateway, requests };
}

function baseSeats() {
  return [
    { seat: 1, role: 'host' },
    { seat: 2, role: 'granter' },
    { seat: 3, role: 'villager' },
    { seat: 4, role: 'minion' },
    { seat: 5, role: 'demon' },
  ];
}

function startEngine(
  plugins: readonly CharacterPlugin[],
  responder: (req: DecisionRequest<unknown>) => unknown = () => {
    throw new Error('unexpected decision');
  },
  _seats = baseSeats(),
): { engine: GameEngine; requests: DecisionRequest<unknown>[] } {
  const registry = makeRegistry(plugins);
  const { gateway, requests } = createRecordingGateway(responder);
  const engine = createGameEngine({ registry, gateway, random: fixedRandom });
  return { engine, requests };
}

describe('decoupled GrantedAbility host and storyteller seat 0 carrier', () => {
  it('runs multiple granted abilities on one seat with isolated state and dynamic mid-night scheduling', async () => {
    const log: string[] = [];
    let providersSeen: number[] = [];

    const host: CharacterPlugin = {
      id: 'host',
      team: 'townsfolk',
      firstNightOrder: 10,
      order: 10,
      hooks: {
        onFirstNight: async (ctx) => {
          await ctx.grantAbility!({ role: 'extra-a' });
          await ctx.grantAbility!({ role: 'extra-b' });
          providersSeen = ctx.abilityProviders('extra-a').map(p => p.seat);
        },
      },
    };
    const extraA: CharacterPlugin = {
      id: 'extra-a',
      team: 'townsfolk',
      firstNightOrder: 30,
      order: 30,
      hooks: {
        onFirstNight: async (ctx) => {
          await ctx.update(d => { d.state.count = ((d.state.count as number | undefined) ?? 0) + 1; });
          log.push(`a:${ctx.self.seat}:${ctx.state.count}`);
        },
        onNight: async (ctx) => {
          await ctx.update(d => { d.state.count = ((d.state.count as number | undefined) ?? 0) + 1; });
          log.push(`a-n2:${ctx.self.seat}:${ctx.state.count}`);
        },
        onDawn: async (ctx) => {
          log.push(`a-dawn:${ctx.self.seat}:${ctx.state.count}`);
        },
      },
    };
    const extraB: CharacterPlugin = {
      id: 'extra-b',
      team: 'outsider',
      firstNightOrder: 40,
      order: 40,
      hooks: {
        onFirstNight: async (ctx) => {
          await ctx.update(d => { d.state.count = 99; });
          log.push(`b:${ctx.self.seat}:${ctx.state.count}`);
        },
        passive: {
          deathImmunity: (ctx, intent) => intent.target.seat === ctx.self.seat && intent.tags.includes('demon-ability'),
        },
      },
    };
    const granter: CharacterPlugin = { id: 'granter', team: 'townsfolk', hooks: {} };
    const villager: CharacterPlugin = { id: 'villager', team: 'townsfolk', hooks: {} };
    const minion: CharacterPlugin = { id: 'minion', team: 'minion', hooks: {} };
    const demon: CharacterPlugin = {
      id: 'demon',
      team: 'demon',
      order: 50,
      hooks: {
        onNight: async (ctx) => {
          await ctx.kill({ seat: 1, alive: true }, { tags: ['demon-ability'] });
        },
      },
    };

    const { engine } = startEngine([host, extraA, extraB, granter, villager, minion, demon]);
    await engine.start({
      gameId: 'g-multi' as GameId,
      script: { roles: ['host', 'extra-a', 'extra-b', 'granter', 'villager', 'minion', 'demon'], minPlayers: 5, maxPlayers: 15 },
      seats: baseSeats(),
      options: { spectatorVisibility: 'public' },
    });

    const st = { kind: 'storyteller' as const };
    expect(providersSeen).toEqual([1]);
    expect(log).toEqual(['a:1:1', 'b:1:99']);

    await engine.dispatch({ type: 'enterDay', actor: st });
    expect(log).toEqual(['a:1:1', 'b:1:99', 'a-dawn:1:1']);

    await engine.dispatch({ type: 'endDay', actor: st });
    await engine.dispatch({ type: 'enterNight', actor: st });

    // Seat 1 survived the demon attack because granted extra-b provided deathImmunity,
    // and extra-a incremented its isolated state without colliding with extra-b's count = 99.
    expect(engine.state.players.find(p => p.seat === 1)?.alive).toBe(true);
    expect(log).toContain('a-n2:1:2');
  });

  it('evaluates impairmentMode="granter" independently of owner malady and revokes when granter dies', async () => {
    const observations: Array<{ night: number; ownerPoisoned: boolean; abilityImpaired: boolean }> = [];
    const lostReasons: string[] = [];

    const host: CharacterPlugin = { id: 'host', team: 'townsfolk', hooks: {} };
    const granter: CharacterPlugin = {
      id: 'granter',
      team: 'minion',
      firstNightOrder: 10,
      hooks: {
        onFirstNight: async (ctx) => {
          // Boffin-style: granter (seat 2) grants a Townsfolk ability to demon (seat 5).
          await ctx.grantAbility!({
            seat: 5,
            role: 'boffin-gift',
            impairmentMode: 'granter',
          });
        },
      },
    };
    const gift: CharacterPlugin = {
      id: 'boffin-gift',
      team: 'townsfolk',
      firstNightOrder: 30,
      order: 30,
      hooks: {
        onFirstNight: async (ctx) => {
          observations.push({
            night: ctx.nightNumber,
            ownerPoisoned: ctx.self.status.poisoned,
            abilityImpaired: ctx.ability.impaired ?? false,
          });
        },
        onNight: async (ctx) => {
          observations.push({
            night: ctx.nightNumber,
            ownerPoisoned: ctx.self.status.poisoned,
            abilityImpaired: ctx.ability.impaired ?? false,
          });
        },
        onAbilityLost: async (_ctx, event) => {
          lostReasons.push(event.reason);
        },
      },
    };
    const poisoner: CharacterPlugin = {
      id: 'villager',
      team: 'townsfolk',
      firstNightOrder: 20,
      order: 20,
      hooks: {
        onFirstNight: async (ctx) => {
          // Night 1: poison the demon (seat 5). Boffin gift must remain unimpaired!
          await ctx.update(d => { d.effects.create({ target: 5, kind: 'poisoned', key: 'n1' }); });
        },
        onNight: async (ctx) => {
          // Night 2: poison the granter (seat 2). Now Boffin gift MUST be impaired!
          await ctx.update(d => { d.effects.create({ target: 2, kind: 'poisoned', key: 'n2' }); });
        },
      },
    };
    const killer: CharacterPlugin = { id: 'minion', team: 'townsfolk', hooks: {} };
    const demon: CharacterPlugin = {
      id: 'demon',
      team: 'demon',
      order: 60,
      hooks: {
        onNight: async (ctx) => {
          if (ctx.nightNumber === 2) {
            // Kill the granter (seat 2) on Night 2.
            await ctx.kill({ seat: 2, alive: true }, { tags: ['demon-ability'] });
          }
        },
      },
    };

    const { engine } = startEngine([host, granter, gift, poisoner, killer, demon]);
    await engine.start({
      gameId: 'g-boffin' as GameId,
      script: { roles: ['host', 'granter', 'boffin-gift', 'villager', 'minion', 'demon'], minPlayers: 5, maxPlayers: 15 },
      seats: [
        { seat: 1, role: 'host' },
        { seat: 2, role: 'granter' },
        { seat: 3, role: 'villager' },
        { seat: 4, role: 'minion' },
        { seat: 5, role: 'demon' },
      ],
      options: { spectatorVisibility: 'public' },
    });

    const st = { kind: 'storyteller' as const };
    expect(observations[0]).toEqual({ night: 1, ownerPoisoned: true, abilityImpaired: false });

    await engine.dispatch({ type: 'enterDay', actor: st });
    await engine.dispatch({ type: 'endDay', actor: st });
    await engine.dispatch({ type: 'enterNight', actor: st });

    expect(observations[1]).toEqual({ night: 2, ownerPoisoned: true, abilityImpaired: true });
    // Granter died on Night 2 -> granted ability lost and removed.
    expect(lostReasons).toEqual(['death']);
    expect(engine.state.grantedAbilities ?? []).toHaveLength(0);

    // Night 3: gift must NOT run again.
    await engine.dispatch({ type: 'enterDay', actor: st });
    await engine.dispatch({ type: 'endDay', actor: st });
    await engine.dispatch({ type: 'enterNight', actor: st });
    expect(observations).toHaveLength(2);
  });

  it('supports STORYTELLER_SEAT (0) carrier with storyteller choose routing, truth inform, kill, and clean nightAwakened', async () => {
    const pickedTargets: number[] = [];
    const seenAwakened: number[][] = [];

    const host: CharacterPlugin = {
      id: 'host',
      team: 'townsfolk',
      hooks: {
        onDeath: async (ctx) => {
          // Plague Doctor style: on death, storyteller (seat 0) gains a minion ability that persists after granter death.
          await ctx.grantAbility!({
            seat: STORYTELLER_SEAT,
            role: 'st-assassin',
            impairmentMode: 'none',
            persistAfterGranterDeath: true,
          });
        },
      },
    };
    const stAssassin: CharacterPlugin = {
      id: 'st-assassin',
      team: 'minion',
      order: 25,
      hooks: {
        onNight: async (ctx) => {
          const target = await ctx.choose.player({
            prompt: '说书人使用刺客能力：选择一名玩家',
            candidates: ctx.players.filter(p => p.alive).map(p => ({ seat: p.seat, alive: p.alive })),
          });
          pickedTargets.push(target.seat);
          await ctx.inform({ type: 'stewardPlayer', player: { seat: target.seat } });
          await ctx.kill(target);
        },
      },
    };
    const watcher: CharacterPlugin = {
      id: 'granter',
      team: 'townsfolk',
      order: 40,
      hooks: {
        onNight: async (ctx) => {
          seenAwakened.push([...ctx.nightAwakened]);
        },
      },
    };
    const villager: CharacterPlugin = { id: 'villager', team: 'townsfolk', hooks: {} };
    const minion: CharacterPlugin = { id: 'minion', team: 'minion', hooks: {} };
    const demon: CharacterPlugin = {
      id: 'demon',
      team: 'demon',
      order: 15,
      hooks: {
        onNight: async (ctx) => {
          if (ctx.nightNumber === 2) {
            await ctx.kill({ seat: 1, alive: true }, { tags: ['demon-ability'] });
          }
        },
      },
    };

    const { engine, requests } = startEngine(
      [host, stAssassin, watcher, villager, minion, demon],
      (req) => {
        if (req.kind === 'storyteller') {
          const q = req.question as { type: string };
          if (q.type === 'choosePlayer') return [{ seat: 3, alive: true }];
        }
        throw new Error(`unexpected decision: ${req.kind}`);
      },
    );

    await engine.start({
      gameId: 'g-st0' as GameId,
      script: { roles: ['host', 'st-assassin', 'granter', 'villager', 'minion', 'demon'], minPlayers: 5, maxPlayers: 15 },
      seats: baseSeats(),
      options: { spectatorVisibility: 'public' },
    });

    const st = { kind: 'storyteller' as const };
    await engine.dispatch({ type: 'enterDay', actor: st });
    await engine.dispatch({ type: 'endDay', actor: st });
    await engine.dispatch({ type: 'enterNight', actor: st });

    // Demon killed seat 1 on Night 2 (order 15) -> host.onDeath granted st-assassin to seat 0
    // -> scheduler dynamically enqueued order 25 on the SAME night!
    expect(pickedTargets).toEqual([3]);
    expect(engine.state.players.find(p => p.seat === 3)?.alive).toBe(false);
    // Decision was routed as storyteller decision, not player seat 0.
    expect(requests.some(r => r.kind === 'storyteller')).toBe(true);
    expect(requests.every(r => r.ownerSeat !== STORYTELLER_SEAT)).toBe(true);
    // Seat 0 never pollutes state.players or nightAwakened.
    expect(engine.state.players.some(p => p.seat === STORYTELLER_SEAT)).toBe(false);
    expect(seenAwakened[0]).not.toContain(STORYTELLER_SEAT);
    // Storyteller inform was recorded in truth journal without failing positive-seat validation.
    expect(engine.state.journal.entries.some(
      e => e.audience.kind === 'truth' && e.event.type === 'ruling.made' && e.event.rule === 'storytellerInformation',
    )).toBe(true);
  });

  it('revokes granted abilities when granter changes role and supports granted identity registration + winClaim', async () => {
    const lostReasons: string[] = [];
    let registeredTeam = '';

    const host: CharacterPlugin = {
      id: 'host',
      team: 'townsfolk',
      firstNightOrder: 10,
      hooks: {
        onFirstNight: async (ctx) => {
          await ctx.grantAbility!({ seat: 3, role: 'recluse-like' });
          const id = await ctx.registration.identity({ seat: 3, alive: true }, 'role');
          registeredTeam = id.team;
          await ctx.changeRole({ seat: 1, alive: true }, 'villager');
        },
      },
    };
    const recluseLike: CharacterPlugin = {
      id: 'recluse-like',
      team: 'outsider',
      hooks: {
        onIdentityRegistration: (_ctx, event) => (
          event.reading === 'role'
            ? { ...event.truth, role: 'minion', team: 'minion' }
            : event.truth
        ),
        onAbilityLost: async (_ctx, event) => {
          lostReasons.push(event.reason);
        },
      },
    };
    const granter: CharacterPlugin = { id: 'granter', team: 'townsfolk', hooks: {} };
    const villager: CharacterPlugin = { id: 'villager', team: 'townsfolk', hooks: {} };
    const minion: CharacterPlugin = { id: 'minion', team: 'minion', hooks: {} };
    const demon: CharacterPlugin = { id: 'demon', team: 'demon', hooks: {} };

    const { engine } = startEngine([host, recluseLike, granter, villager, minion, demon]);
    await engine.start({
      gameId: 'g-reg-revoke' as GameId,
      script: { roles: ['host', 'recluse-like', 'granter', 'villager', 'minion', 'demon'], minPlayers: 5, maxPlayers: 15 },
      seats: baseSeats(),
      options: { spectatorVisibility: 'public' },
    });

    expect(registeredTeam).toBe('minion');
    expect(lostReasons).toEqual(['roleChange']);
    expect(engine.state.grantedAbilities ?? []).toHaveLength(0);
  });
});
