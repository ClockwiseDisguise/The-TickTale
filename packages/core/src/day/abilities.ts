import type { GameState } from '../domain/game-state.js';
import type { JournalEntry } from '../journal/index.js';
import type { PublicClaim } from '../plugin/hooks.js';
import type { PluginContext } from '../plugin/plugin-context.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import type { GrantedAbility } from '../plugin/granted-ability.js';
import type { DayAbilityKnowledgeInput, DayAbilityStage, DayDeclarationDefinition, DayPrivateVisitRequest, DayPrivateVisitDefinition, KnownDayAbilityProjection } from './ability-types.js';

const ORDINARY_STAGES: readonly DayAbilityStage[] = Object.freeze(['chat', 'nominations', 'debate']);

export function resolveDayDeclaration(registry: CharacterRegistry, claim: PublicClaim): DayDeclarationDefinition {
  const matches = registry.all().flatMap(plugin => plugin.dayAbilities?.declarations ?? []).filter(def => def.matches(claim));
  if (matches.length > 1) throw new Error('Ambiguous day declaration policy');
  return matches[0] ?? { id: claim.type, matches: candidate => candidate.type === claim.type, quota: { key: claim.type, limit: 1 } };
}

export function resolveDayPrivateVisit(registry: CharacterRegistry, request: DayPrivateVisitRequest): DayPrivateVisitDefinition | undefined {
  const matches = registry.all().flatMap(plugin => plugin.dayAbilities?.visits ?? []).filter(def => def.matches(request));
  if (matches.length > 1) throw new Error('Ambiguous private visit policy');
  return matches[0];
}

/** A shared guess only consumes the invitee's visible prompt when that seat submits. */
export function invitedGuess(registry: CharacterRegistry, definition: DayPrivateVisitDefinition,
  { seat, entries, role: knownRole, identityOrigin }: Pick<DayAbilityKnowledgeInput, 'seat' | 'entries' | 'role' | 'identityOrigin'>) {
  if (!definition.invitedBy) return;
  const { role, team, accepts } = definition.invitedBy;
  const invitation = entries.find(({ event, audience }) => audience.kind === 'seat' && audience.seat === seat
    && event.type === 'information.received' && event.recipientSeat === seat && event.channel === 'setup'
    && (accepts ? accepts(event.actualMessage) : event.actualMessage.type === 'roleInPlay' && event.actualMessage.role === role));
  if (!invitation) return;
  // A later delivered identity can end eligibility. Never inspect hidden role changes here.
  if (knownRole && identityOrigin && identityOrigin.seq > invitation.seq && registry.get(knownRole)?.team !== team) return;
  const latest = entries.findLast(({ seq, event, audience }) => seq > invitation.seq && audience.kind === 'seat' && audience.seat === seat
    && event.type === 'information.received' && event.recipientSeat === seat && event.actualMessage.type === 'identity')?.event;
  if (latest?.type === 'information.received' && latest.actualMessage.type === 'identity'
    && registry.get(latest.actualMessage.role)?.team !== team) return;
  const used = entries.some(entry => isGuestGuess(entry, definition.id)
    && entry.audience.kind === 'seat' && entry.audience.seat === seat);
  return { role: definition.id, ...(accepts ? {} : { guessRole: role }), epoch: invitation.id, remaining: used ? 0 : 1 };
}

export function isGuestGuess({ phase, event }: JournalEntry, role: string): boolean {
  return phase === 'day' && event.type === 'choice.made' && event.displayRole === role && event.grantedByOther === true;
}

export function declarationStages(def: Pick<DayDeclarationDefinition, 'stages'>): readonly DayAbilityStage[] {
  return def.stages ?? ORDINARY_STAGES;
}

export function declarationCanInterrupt(def: DayDeclarationDefinition, stage: DayAbilityStage): boolean {
  return def.interrupts?.some(allowed => allowed === stage) ?? false;
}

/** The execution sequence is server-only. A completed day without a public execution has no such window. */
export function declarationQuota(def: DayDeclarationDefinition, claim: PublicClaim, state?: GameState): { key: string; limit: number; units: number; execution?: number } {
  const quota = { key: def.quota?.key ?? def.id, limit: def.quota?.limit ?? 1, units: def.quota?.units?.(claim) ?? 1 };
  if (!quota.key.trim() || !Number.isSafeInteger(quota.limit) || quota.limit < 0 || !Number.isSafeInteger(quota.units) || quota.units < 1) throw new Error('Invalid declaration quota');
  if (def.quota?.scope === 'execution' && state?.phase === 'day' && !state.dayState.dayEnded && state.dayState.executedToday) {
    const execution = state.journal.entries.findLast(entry => entry.day === state.dayNumber && entry.phase === 'day'
      && entry.audience.kind === 'public' && entry.event.type === 'execution.resolved');
    if (execution) return { ...quota, execution: execution.seq };
  }
  return quota;
}

export function projectKnownDayAbilities(registry: CharacterRegistry, input: DayAbilityKnowledgeInput, grants?: readonly GrantedAbility[]): KnownDayAbilityProjection {
  if (input.entries.some(({event}) => event.type === 'information.received' && event.recipientSeat === input.seat
    && event.actualMessage.type === 'abilityState' && event.actualMessage.permanent)) return {abilities:[],remaining:0};
  const project = (request: DayAbilityKnowledgeInput, ancestors: ReadonlySet<string>): KnownDayAbilityProjection => {
    if (!request.role || ancestors.has(request.role)) return { abilities: [] };
    const implementation = registry.get(request.role)?.dayAbilities?.project;
    if (!implementation) return { abilities: [] };
    const entries = Object.freeze(structuredClone(request.entries.filter(entry => entry.audience.kind === 'public' || (entry.audience.kind === 'seat' && entry.audience.seat === input.seat))));
    const origin = request.origin ? entries.find(entry => entry.id === request.origin!.id) : undefined;
    const chain = new Set([...ancestors, request.role]);
    return implementation({ ...request, entries, origin, role: request.role,
      project: delegated => project({ ...request, ...delegated, seat: input.seat, day: input.day }, chain) });
  };
  const own = project(input, new Set());
  const invitations = registry.all().flatMap(plugin => plugin.dayAbilities?.visits ?? []).flatMap(visit =>
    invitedGuess(registry, visit, input) ?? []);
  for (const plugin of registry.all()) {
    const offer = plugin.maskGrants?.invitation?.(input);
    if (offer) invitations.push(offer);
  }
  // Only publish anonymous inputs for a mask the viewer already knows they have.
  // Never pass grant identities or their state to the ordinary knowledge projection.
  const masked = grants?.flatMap(grant => {
    if (grant.seat !== input.seat || !grant.maskedBy || !own.abilities.some(item => item.role === grant.maskedBy)) return [];
    return registry.get(grant.maskedBy)?.maskGrants?.day?.(grant.role, input) ?? [];
  }) ?? [];
  return invitations.length || masked.length ? { ...own, abilities: [...own.abilities, ...invitations, ...masked] } : own;
}

export function getActualDayAbility(ctx: PluginContext, registry: CharacterRegistry, actionId: string) {
  const mask = ctx.grantedAbilities?.find(grant => grant.id === ctx.ability.instanceId)?.maskedBy;
  if (mask) return registry.get(mask)?.maskGrants?.actual?.(ctx, actionId);
  return registry.get(ctx.ability.role)?.dayAbilities?.actual?.(ctx, actionId);
}

/** Public admission never probes an unannounced actual death or apparent-life ability. */
export function isPubliclyAlive(state: GameState, seat: number): boolean {
  const latest = state.journal.entries.findLast(entry => entry.audience.kind === 'public' && entry.event.type === 'life.announced' && entry.event.seat === seat);
  return latest?.event.type === 'life.announced' ? latest.event.alive : true;
}
