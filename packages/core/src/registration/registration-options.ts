import type { GameState } from '../domain/game-state.js';
import { findPlayer } from '../domain/game-state.js';
import { statusOf } from '../domain/status.js';
import type { Player } from '../domain/player.js';
import type { PluginContext } from '../plugin/plugin-context.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import { prepareGameEvents } from '../journal/index.js';
import type { JournalInput } from '../journal/index.js';
import { IdentityRegistrationError } from './identity-registration.js';
import type { RegistrationContext, RegistrationPlan, RegistrationPlanQuery, RegistrationQuery, RegisteredIdentity } from './registration-context.js';

interface RegistrationPlannerDeps {
  readonly nextPlanId?: () => string;
  readonly registry: CharacterRegistry;
  readonly buildContext: (player: Player) => PluginContext | Promise<PluginContext>;
  readonly authority: () => string;
  readonly source: () => Omit<RegistrationQuery, 'targetSeat' | 'reading' | 'purpose'> & { actionId: string };
}
const equal = (left: RegisteredIdentity, right: RegisteredIdentity) => left.seat === right.seat
  && left.role === right.role && left.team === right.team && left.alignment === right.alignment;
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}

/** Server-owned candidate plans. Reading a plan performs no registration and opens no decisions. */
export function createRegistrationPlanner(state: GameState, deps: RegistrationPlannerDeps): Pick<RegistrationContext, 'prepare' | 'commit'> {
  let sequence = 0;
  let authoritySequence = 0;
  let previousAuthority: string | undefined;
  let authorityRevision = '';
  const plans = new Map<string, { plan: RegistrationPlan; signature: string; authority: string; source: string; committed?: string }>();
  const revisionFor = (authority: string) => {
    if (authority !== previousAuthority) {
      previousAuthority = authority;
      authorityRevision = `${state.gameId}:registration-authority:${++authoritySequence}`;
    }
    return authorityRevision;
  };
  return {
    async prepare(reads, options = {}) {
      const unique = [...new Map(reads.map(read => [JSON.stringify([read.player.seat, read.reading, read.purpose]), read])).values()];
      // Materialize host contexts before taking the authority snapshot. Legacy state
      // restoration may initialize an ability identity while building its first context.
      const contexts = new Map<number, PluginContext>();
      for (const read of unique) {
        const player = findPlayer(state, read.player.seat);
        const plugin = player && deps.registry.get(player.role);
        if (!player || !plugin) throw new IdentityRegistrationError('registration target is unavailable');
        const status = statusOf(player);
        if (!status.drunk && !status.poisoned && plugin.hooks.onIdentityRegistration && !contexts.has(player.seat)) {
          contexts.set(player.seat, await deps.buildContext(player));
        }
      }
      const source = deps.source();
      const authority = deps.authority();
      const id = options.queryId ?? deps.nextPlanId?.() ?? `${source.actionId}:query:${++sequence}`;
      const signature = JSON.stringify([unique.map(read => [read.player.seat, read.reading, read.purpose]), options.eventRecordId]);
      const sourceKey = JSON.stringify(source);
      const previous = plans.get(id);
      if (previous && (previous.signature !== signature || previous.source !== sourceKey)) throw new IdentityRegistrationError('registration query identity was reused for a different scope');
      if (previous?.authority === authority) return previous.plan;
      const revision = (previous?.plan.revision ?? 0) + 1;
      const token = revisionFor(authority);
      const queries: RegistrationPlanQuery[] = [];
      for (const read of unique) {
        const player = findPlayer(state, read.player.seat);
        const plugin = player && deps.registry.get(player.role);
        if (!player || !plugin) throw new IdentityRegistrationError('registration target is unavailable');
        const actual: RegisteredIdentity = { seat: player.seat, role: player.role, team: plugin.team, alignment: player.alignment };
        const scope = { ...source, queryId: id, authorityRevision: token, targetSeat: player.seat, reading: read.reading,
          ...(read.purpose ? { purpose: read.purpose } : {}), ...(options.eventRecordId ? { eventRecordId: options.eventRecordId } : {}) };
        const status = statusOf(player);
        let candidates: readonly RegisteredIdentity[] = [actual];
        if (!status.drunk && !status.poisoned && plugin.hooks.onIdentityRegistration) {
          const enumerate = plugin.hooks.onIdentityRegistrationOptions;
          if (!enumerate) throw new IdentityRegistrationError('pure registration options are unavailable for ' + plugin.id);
          candidates = enumerate(contexts.get(player.seat)!, { askerSeat: source.askerSeat, reading: read.reading, truth: actual, query: scope });
          if (!Array.isArray(candidates) || !candidates.length) throw new IdentityRegistrationError('registration options must be a nonempty synchronous array');
        }
        const canonical: RegisteredIdentity[] = [];
        for (const candidate of candidates) {
          if (candidate.seat !== player.seat || !deps.registry.has(candidate.role)
            || !['good', 'evil'].includes(candidate.alignment)
            || (read.reading === 'alignment' && (candidate.role !== actual.role || candidate.team !== actual.team))
            || (read.reading === 'team' && (candidate.role !== actual.role || candidate.alignment !== actual.alignment))
            || (read.reading === 'role' && (candidate.alignment !== actual.alignment || deps.registry.get(candidate.role)?.team !== candidate.team))) {
            throw new IdentityRegistrationError('invalid pure registration candidate');
          }
          if (!canonical.some(value => equal(value, candidate))) canonical.push({ ...candidate });
        }
        canonical.sort((a, b) => Number(!equal(a, actual)) - Number(!equal(b, actual)) || a.role.localeCompare(b.role) || a.alignment.localeCompare(b.alignment));
        queries.push({ id: `${id}:${queries.length}`, targetSeat: player.seat, reading: read.reading,
          ...(read.purpose ? { purpose: read.purpose } : {}), actual, candidates: canonical, scope });
      }
      if (deps.authority() !== authority) throw new IdentityRegistrationError('registration authority changed during candidate preparation');
      const plan = freeze({ id, revision, authorityRevision: token, queries });
      plans.set(id, { plan, signature, authority, source: sourceKey });
      return plan;
    },
    async commit(plan, choices) {
      const saved = plans.get(plan.id);
      if (!saved || saved.plan !== plan || deps.authority() !== saved.authority || JSON.stringify(deps.source()) !== saved.source) {
        throw new IdentityRegistrationError('stale registration plan');
      }
      if (choices.length !== plan.queries.length || new Set(choices.map(choice => choice.queryId)).size !== choices.length) throw new IdentityRegistrationError('incomplete registration choices');
      const inputs: JournalInput[] = [];
      const accepted: RegisteredIdentity[] = [];
      for (const query of plan.queries) {
        const choice = choices.find(value => value.queryId === query.id);
        const candidate = choice && query.candidates.find(value => equal(value, choice.identity));
        if (!candidate) throw new IdentityRegistrationError('illegal registration choice');
        accepted.push(candidate);
        if (!equal(candidate, query.actual)) inputs.push({ audience: { kind: 'truth' }, actionId: query.scope.actionId, event: {
          type: 'registration.resolved', seat: query.targetSeat, askerSeat: query.scope.askerSeat, reading: query.reading, query: query.scope,
          before: { role: query.actual.role, team: query.actual.team, alignment: query.actual.alignment },
          after: { role: candidate.role, team: candidate.team, alignment: candidate.alignment },
        } });
      }
      const commitment = JSON.stringify(accepted);
      if (saved.committed !== undefined) {
        if (saved.committed !== commitment) throw new IdentityRegistrationError('registration plan already committed with another answer');
        return;
      }
      const entries = prepareGameEvents(state, inputs);
      state.journal.entries.push(...entries);
      saved.committed = commitment;
    },
  };
}
