import { createGameEngine, type CharacterPlugin, type DecisionRequest, type GameId, type PluginContext } from '@ticktale/core';
import { makeRegistry } from '../../core/test/night-test-kit.js';

export const st = { kind: 'storyteller' as const };
export const idle = (id: string, team: CharacterPlugin['team'] = 'townsfolk'): CharacterPlugin => ({ id, team, hooks: {} });

export async function grantedRolesFixture(role: CharacterPlugin, options: {
  extras?: CharacterPlugin[]; seats?: string[];
  decide?: (q: Record<string, any>, req: DecisionRequest<unknown>) => unknown;
  driver?: (ctx: PluginContext) => Promise<void>;
} = {}) {
  let control!: PluginContext;
  let owner!: PluginContext;
  const requests: DecisionRequest<unknown>[] = [];
  const driver: CharacterPlugin = { id: 'driver', team: 'townsfolk', firstNightOrder: 1, order: 1,
    hooks: { onSetup: async ctx => { control = ctx; }, onFirstNight: options.driver, onNight: options.driver } };
  const hostedRole: CharacterPlugin = { ...role, hooks: { ...role.hooks, onSetup: async ctx => { owner = ctx; return role.hooks.onSetup?.(ctx); } } };
  const plugins = [idle('villager'), idle('other'), idle('minion', 'minion'), idle('demon', 'demon'), driver, hostedRole, ...(options.extras ?? [])];
  const registry = makeRegistry(plugins);
  const engine = createGameEngine({ registry, random: { next: () => 0, int: min => min, pick: a => a[0]!, shuffle: a => a },
    gateway: { closed: false, open: req => {
      requests.push(req as DecisionRequest<unknown>);
      const q = req.question as Record<string, any>;
      let value = options.decide?.(q, req as DecisionRequest<unknown>);
      if (value === undefined) {
        if (q.type === 'chooseRole') value = q.candidates[0];
        else if (q.type === 'choosePlayer') value = q.candidates.slice(0, q.count?.min ?? 1);
        else if (q.type === 'freeform' && q.form?.type === 'confirmation') value = { confirmed: true };
        else if (q.type === 'freeform') value = true;
        else throw new Error(`Unexpected decision ${JSON.stringify(q)}`);
      }
      return Promise.resolve(req.parse(value));
    }, answer() {}, abandon() {}, close() {}, pending: () => [] },
  });
  const seats = [...(options.seats ?? [role.id, 'driver', 'villager', role.team === 'minion' ? 'other' : 'minion', 'demon'])];
  if (role.team === 'outsider') seats.push('other');
  await engine.start({ gameId: 'granted-roles' as GameId, script: { roles: [...new Set(plugins.map(p => p.id))], minPlayers: 5, maxPlayers: 15 },
    seats: seats.map((r, i) => ({ seat: i + 1, role: r })), outsiderChoices: new Map(seats.flatMap((r, i) => r === 'hermit' ? [[i + 1, 0] as const] : [])), options: { spectatorVisibility: 'public' } });
  const next = async () => { await engine.dispatch({ type: 'enterDay', actor: st }); await engine.dispatch({ type: 'endDay', actor: st }); await engine.dispatch({ type: 'enterNight', actor: st }); };
  const messages = (seat: number) => engine.state.journal.entries.flatMap(e => e.audience.kind === 'seat' && e.audience.seat === seat && e.event.type === 'information.received' ? [e.event.actualMessage] : []);
  return { engine, control: () => control, owner: () => owner, requests, next, messages };
}
