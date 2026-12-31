import type { GameState } from '../domain/game-state.js';
import { applyExternalRegistration, externalOption } from './external-registration.js';
import { findPlayer } from '../domain/game-state.js';
import { statusOf } from '../domain/status.js';
import { activeGrantedAbilities, isAbilitySilenced } from '../plugin/ability-presence.js';
import type { CharacterPlugin } from '../plugin/character-plugin.js';
import type { Player } from '../domain/player.js';
import type { PluginContext } from '../plugin/plugin-context.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import { prepareGameEvents } from '../journal/index.js';
import type { JournalInput } from '../journal/index.js';
import { IdentityRegistrationError, registeredTruthOf, validRegisteredRoleTeam } from './identity-registration.js';
import type { RegistrationContext, RegistrationPlan, RegistrationPlanQuery, RegistrationQuery, RegisteredIdentity } from './registration-context.js';

interface RegistrationPlannerDeps {
  readonly buildGrantedContext?: (grant: import('../plugin/granted-ability.js').GrantedAbility) => PluginContext | Promise<PluginContext>;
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
      const contexts = new Map<number, { context: PluginContext; plugin: CharacterPlugin }[]>();
      for (const read of unique) {
        const player = findPlayer(state, read.player.seat);
        const plugin = player && deps.registry.get(player.role);
        if (!player || !plugin) throw new IdentityRegistrationError('registration target is unavailable');
        if (contexts.has(player.seat)) continue;
        const chain: { context: PluginContext; plugin: CharacterPlugin }[] = [];
        const status = statusOf(player);
        if (!status.drunk && !status.poisoned && !isAbilitySilenced(state, deps.registry, player.seat, player.role) && plugin.hooks.onIdentityRegistration) chain.push({ context: await deps.buildContext(player), plugin });
        if (deps.buildGrantedContext) for (const grant of activeGrantedAbilities(state, deps.registry, { seat: player.seat, allowDead: true })) {
          const grantedPlugin = deps.registry.get(grant.role)!;
          if (grant.mode === 'actual' && grantedPlugin.hooks.onIdentityRegistration) chain.push({ context: await deps.buildGrantedContext(grant), plugin: grantedPlugin });
        }
        contexts.set(player.seat, chain);
      }
      // External projections use their own bindings too. Materialize them before
      // authority is captured so legacy ability identities cannot change mid-plan.
      for (const owner of state.players) if (deps.registry.get(owner.role)?.hooks.onExternalIdentityOption || deps.registry.get(owner.role)?.hooks.passive?.externalIdentityRegistration) await deps.buildContext(owner);
      if (deps.buildGrantedContext) for (const grant of activeGrantedAbilities(state, deps.registry)) {
        if (grant.mode === 'actual' && (deps.registry.get(grant.role)?.hooks.onExternalIdentityOption || deps.registry.get(grant.role)?.hooks.passive?.externalIdentityRegistration)) await deps.buildGrantedContext(grant);
      }
      const source = deps.source();
      const authority = JSON.stringify([deps.authority(), state.demonHolderSeat]);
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
        const actual = registeredTruthOf(player, deps.registry, state);
        const scope = { ...source, queryId: id, authorityRevision: token, targetSeat: player.seat, reading: read.reading,
          ...(read.purpose ? { purpose: read.purpose } : {}), ...(options.eventRecordId ? { eventRecordId: options.eventRecordId } : {}) };
        let candidates: readonly RegisteredIdentity[] = [actual];
        for (const binding of contexts.get(player.seat) ?? []) {
          const enumerate = binding.plugin.hooks.onIdentityRegistrationOptions;
          if (!enumerate) throw new IdentityRegistrationError('pure registration options are unavailable for ' + binding.plugin.id);
          const next: RegisteredIdentity[] = [];
          for (const truth of candidates) {
            const options = enumerate(binding.context, { askerSeat: source.askerSeat, reading: read.reading, truth, query: scope });
            if (!Array.isArray(options) || !options.length) throw new IdentityRegistrationError('registration options must be a nonempty synchronous array');
            for (const option of options) if (!next.some(value => equal(value, option))) next.push(option);
          }
          candidates = next;
        }
        const canonical: RegisteredIdentity[] = [];
        for (const candidate of candidates) {
          const projected = await applyExternalRegistration(state, deps, read.player,
            { askerSeat: source.askerSeat, reading: read.reading, truth: actual, query: scope }, candidate);
          if (projected.seat !== player.seat || !deps.registry.has(projected.role)
            || !['good', 'evil'].includes(projected.alignment)
            || (read.reading === 'alignment' && (projected.role !== actual.role || projected.team !== actual.team))
            || (read.reading === 'team' && (projected.role !== actual.role || projected.alignment !== actual.alignment))
            || (read.reading === 'role' && (projected.alignment !== actual.alignment || !validRegisteredRoleTeam(projected,player,deps.registry,state)))) {
            throw new IdentityRegistrationError('invalid pure registration candidate');
          }
          if (!canonical.some(value => equal(value, projected))) canonical.push({ ...projected });
        }
        const option = await externalOption(state, deps, read.player);
        if (option && !canonical.some(value => equal(value, option.identity))) {
          if (option.identity.seat !== player.seat || !validRegisteredRoleTeam(option.identity, player, deps.registry, state))
            throw new IdentityRegistrationError('invalid external registration candidate');
          canonical.push(option.identity);
        }
        canonical.sort((a, b) => Number(!equal(a, actual)) - Number(!equal(b, actual)) || a.role.localeCompare(b.role) || a.alignment.localeCompare(b.alignment));
        queries.push({ id: `${id}:${queries.length}`, targetSeat: player.seat, reading: read.reading,
          ...(read.purpose ? { purpose: read.purpose } : {}), actual, ...(option ? { linkedAlternative: option.identity } : {}), candidates: canonical, scope });
      }
      if (JSON.stringify([deps.authority(),state.demonHolderSeat]) !== authority) throw new IdentityRegistrationError('registration authority changed during candidate preparation');
      const plan = freeze({ id, revision, authorityRevision: token, queries });
      plans.set(id, { plan, signature, authority, source: sourceKey });
      return plan;
    },
    async commit(plan, choices) {
      const saved = plans.get(plan.id);
      if (!saved || saved.plan !== plan || JSON.stringify([deps.authority(),state.demonHolderSeat]) !== saved.authority || JSON.stringify(deps.source()) !== saved.source) {
        throw new IdentityRegistrationError('stale registration plan');
      }
      if (choices.length !== plan.queries.length || new Set(choices.map(choice => choice.queryId)).size !== choices.length) throw new IdentityRegistrationError('incomplete registration choices');
      const inputs: JournalInput[] = [];
      const accepted: RegisteredIdentity[] = [];
      const linked = new Map<number, boolean>();
      for (const query of plan.queries) {
        const choice = choices.find(value => value.queryId === query.id);
        const candidate = choice && query.candidates.find(value => equal(value, choice.identity));
        if (!candidate) throw new IdentityRegistrationError('illegal registration choice');
        if (query.linkedAlternative) {
          const use = equal(candidate, query.linkedAlternative);
          if (linked.has(query.targetSeat) && linked.get(query.targetSeat) !== use)
            throw new IdentityRegistrationError('inconsistent external registration');
          linked.set(query.targetSeat, use);
        }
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
      for (const [seat, selected] of linked) {
        if (selected) await (await externalOption(state, deps, { seat, alive: findPlayer(state, seat)!.alive }))?.onCommitted?.();
      }
      state.journal.entries.push(...entries);
      saved.committed = commitment;
    },
  };
}
