import type { GameState } from '../domain/game-state.js';
import type { PluginState } from '../plugin/plugin-state.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import type { PluginContext } from '../plugin/plugin-context.js';
import type { Player } from '../domain/player.js';
import type { RegistrationPlan, RegistrationQuery, RegisteredIdentity } from '../registration/registration-context.js';
import { createRegistrationPlanner } from '../registration/registration-options.js';
import { IdentityRegistrationError } from '../registration/identity-registration.js';
import type { DeclarationRegistrationAnswer, DeclarationRegistrationReview } from './ability-types.js';

export interface DeclarationRegistration {
  readonly plan: RegistrationPlan;
  readonly actionId: string;
  readonly actionKey?: string;
  approve(answer: DeclarationRegistrationAnswer): void;
  consume(query: RegistrationQuery): Promise<RegisteredIdentity | undefined>;
}
export interface DeclarationAuthoritySnapshot { revision: number; game: unknown; memories: [number, PluginState][] }
interface DeclarationRegistrationDeps {
  readonly registry: CharacterRegistry;
  readonly buildContext: (player: Player) => PluginContext;
  readonly snapshot: () => DeclarationAuthoritySnapshot;
  readonly actionId: string;
  readonly queryId: string;
  readonly context: PluginContext;
}
const serialize = (value: unknown) => JSON.stringify(value, (_key, nested: unknown) => {
  if (nested instanceof Map) return [...nested];
  if (nested && typeof nested === 'object' && !Array.isArray(nested)) return Object.fromEntries(Object.entries(nested).sort(([a], [b]) => a.localeCompare(b)));
  return nested;
});
const identityEqual = (a: RegisteredIdentity, b: RegisteredIdentity) => serialize(a) === serialize(b);

/** Candidate preparation reserves a capability; it never invokes the live responder or writes facts. */
export async function prepareDeclarationRegistration(
  state: GameState, review: DeclarationRegistrationReview, deps: DeclarationRegistrationDeps,
): Promise<DeclarationRegistration> {
  const source = { actionId: deps.actionId, actionKey: review.actionKey ?? 'passive', askerSeat: deps.context.self.seat,
    abilityRole: deps.context.ability.role, abilityInstanceId: deps.context.ability.instanceId, abilityMode: deps.context.ability.mode };
  for (const read of review.reads) {
    const player = state.players.find(candidate => candidate.seat === read.player.seat);
    if (player) deps.buildContext(player);
  }
  const snapshot = deps.snapshot();
  const before = serialize(snapshot);
  // Only this declared transaction may change the authority before the reserved read.
  const expected = structuredClone(snapshot);
  if (review.spend) {
    const memory = expected.memories.find(([seat]) => seat === source.askerSeat)?.[1];
    if (!memory || !Number.isSafeInteger(review.spend.remaining) || review.spend.remaining < 0) throw new IdentityRegistrationError('invalid declaration spend');
    memory.usesRemaining = { ...memory.usesRemaining, [review.spend.ability]: review.spend.remaining };
    expected.revision++;
  }
  const expectedAuthority = serialize(expected);
  const planner = createRegistrationPlanner(state, { registry: deps.registry, buildContext: deps.buildContext,
    authority: () => serialize(deps.snapshot()), source: () => source });
  const plan = await planner.prepare(review.reads, {queryId: deps.queryId});
  if (serialize(deps.snapshot()) !== before) throw new IdentityRegistrationError('declaration authority changed during preparation');
  let approved: DeclarationRegistrationAnswer | undefined;
  let consumed = false;
  return {
    plan, actionId: source.actionId, ...(review.actionKey ? {actionKey: review.actionKey} : {}),
    approve(answer) {
      if (!answer || !Array.isArray(answer.choices) || approved || answer.planId !== plan.id || answer.revision !== plan.revision || answer.authorityRevision !== plan.authorityRevision
        || answer.choices.length !== plan.queries.length || new Set(answer.choices.map(choice => choice.queryId)).size !== plan.queries.length
        || plan.queries.some(query => !answer.choices.some(choice => choice.queryId === query.id
          && query.candidates.some(candidate => identityEqual(candidate, choice.identity))))) {
        throw new IdentityRegistrationError('invalid declaration registration answer');
      }
      approved = structuredClone(answer);
    },
    async consume(query) {
      if (!approved || consumed) return;
      const prepared = plan.queries.find(candidate => {
        const {queryId: _queryId, authorityRevision: _revision, ...scope} = candidate.scope;
        return serialize(scope) === serialize(query);
      });
      if (!prepared) return;
      consumed = true;
      // A changed board or a second transaction requires the ordinary private C ruling.
      if (serialize(deps.snapshot()) !== expectedAuthority) return;
      const execution = await planner.prepare(review.reads, {queryId: plan.id});
      const withoutAuthority = (value: RegistrationPlan) => value.queries.map(item => {
        const {authorityRevision: _revision, ...scope} = item.scope;
        return {...item, scope};
      });
      if (serialize(withoutAuthority(execution)) !== serialize(withoutAuthority(plan))) return;
      await planner.commit(execution, approved.choices);
      return approved.choices.find(choice => choice.queryId === prepared.id)!.identity;
    },
  };
}
