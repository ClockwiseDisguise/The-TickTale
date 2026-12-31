import type { PluginContext } from '../plugin/plugin-context.js';
import type { DeathQualificationQuery, InteractionContext, InteractionRegistry, InteractionRule, MalfunctionEvidence, RoleChangePolicyContext } from './types.js';

export function roleChangePolicyContext(ctx: PluginContext, ability = ctx.ability): RoleChangePolicyContext {
  const grants = ctx.grantedAbilities?.map(grant => Object.freeze({
    ...grant, statePath:Object.freeze([...grant.statePath]), ...(grant.granter ? {granter:Object.freeze({...grant.granter})} : {}),
  }));
  return Object.freeze({
    ability, self:ctx.self, players:ctx.players, grantedAbilities:grants && Object.freeze(grants), scriptRoles:ctx.scriptRoles,
    clock:Object.freeze({...ctx.clock}), inPreSetup:ctx.inPreSetup, abilityInstanceIdFor:ctx.abilityInstanceIdFor,
    abilityProviders:ctx.abilityProviders, abilityIsEffective:ctx.abilityIsEffective, demonHolder:ctx.demonHolder,
    gameFlags:Object.freeze({get:ctx.gameFlags.get}),
  });
}

/** Each policy owns its lifecycle; retained and simulated abilities need different gates. */
export function createInteractionContext(
  ctx: PluginContext,
  registry: InteractionRegistry,
  applied: (rule: InteractionRule, stage: string) => void = () => {},
): InteractionContext {
  // Reading a review (including reconnects) must never record a rule application.
  function deathQualification(query: DeathQualificationQuery) {
    for (const rule of registry.all()) {
      const match = rule.hooks.qualifiesDeath?.(roleChangePolicyContext(ctx), query);
      if (match) return { rule, reason: match === true ? undefined : match.reason };
    }
  }
  return {
    async emit(event) {
      for (const rule of registry.all()) await rule.hooks.onEvent?.(ctx, event);
    },
    informationPrerequisite(kind) {
      for (const rule of registry.all()) {
        const result = rule.hooks.informationPrerequisite?.(ctx, kind);
        if (result !== undefined) return result;
      }
      return undefined;
    },
    preventsChoiceRedirect(purpose, sourceRole) {
      for (const rule of registry.all()) if (rule.hooks.preventsChoiceRedirect?.(ctx, purpose, sourceRole)) {
        applied(rule, 'preventsChoiceRedirect');
        return true;
      }
      return false;
    },
    allowsAnnouncement: kind => registry.all().every(rule => rule.hooks.allowsAnnouncement?.(ctx, kind) !== false),
    persistentProtection: () => registry.all().some(rule => rule.hooks.persistentProtection?.(ctx) === true),
    allowsImmediateExecution: event => registry.all().every(rule => rule.hooks.allowsImmediateExecution?.(ctx, event) !== false),
    async onTargetsChosen(targets) { for (const rule of registry.all()) await rule.hooks.onTargetsChosen?.(ctx, targets); },
    allowsRoleChange(target, nextRole) {
      const team = ctx.character?.(nextRole)?.team;
      if (team === 'traveler' || team === 'fabled'
        || ctx.players.some(p => p.seat === target.seat && p.team === 'traveler')) return false;
      for (const rule of registry.all()) if (rule.hooks.allowsRoleChange?.(roleChangePolicyContext(ctx), target, nextRole) === false) { applied(rule, 'roleChangeConstraint'); return false; }
      return true;
    },
    allowsDuplicateRole(query) {
      for (const rule of registry.all()) if (rule.hooks.allowsDuplicateRole?.(roleChangePolicyContext(ctx), query)) { applied(rule, 'duplicateRole'); return true; }
      return false;
    },
    async onExecution(event) { for (const rule of registry.all()) await rule.hooks.onExecution?.(ctx, event); },
    playerChoiceCandidates(query) {
      let candidates = query.candidates;
      for (const rule of registry.all()) { const result = rule.hooks.playerChoiceCandidates?.(ctx, { ...query, candidates }); if (result) { candidates = result; applied(rule, 'playerChoiceCandidates'); } }
      return candidates;
    },
    requiredPlayerSeats(query) {
      const seats = new Set<number>();
      for (const rule of registry.all()) {
        const required = rule.hooks.requiredPlayerSeats?.(ctx, query);
        if (!required?.length) continue;
        for (const seat of required) seats.add(seat);
        applied(rule, 'requiredPlayerSeats');
      }
      return [...seats];
    },
    validatePlayerChoice(targets, query = { chooserSeat: ctx.self.seat, candidates: ctx.players, count: targets.length }) {
      return registry.all().every(({hooks}) => hooks.validatePlayerChoice?.(ctx, targets) !== false
        && !hooks.requiredPlayerSeats?.(ctx, query)?.some(seat => !targets.some(player => player.seat === seat)));
    },
    async alignmentDecision(query) {
      let alignment = query.alignment;
      for (const rule of registry.all()) {
        const result = await rule.hooks.alignmentDecision?.(ctx, { ...query, alignment });
        if (result) { alignment = result; applied(rule, 'alignmentDecision'); }
      }
      return alignment;
    },
    async onAbilityAcquired() {
      for (const rule of registry.all()) await rule.hooks.onAbilityAcquired?.(ctx);
    },
    previewDeathQualification: query => deathQualification(query)?.reason,
    qualifiesDeath(query) {
      const match = deathQualification(query);
      if (match) applied(match.rule, 'qualifiesDeath');
      return !!match;
    },
    async interceptDeathLink(event) {
      for (const rule of registry.all()) if (await rule.hooks.interceptDeathLink?.(ctx, event)) { applied(rule, 'interceptDeathLink'); return true; }
      return false;
    },
    async winCondition(event) {
      for (const rule of registry.all()) { const result = await rule.hooks.winCondition?.(ctx, event); if (result) { applied(rule, 'winCondition'); return result; } }
      return null;
    },
    async roleChangeTarget(query) {
      let target = query.target;
      for (const rule of registry.all()) {
        const next = await rule.hooks.roleChangeTarget?.(ctx, { ...query, target });
        if (next) { target = next; applied(rule, 'roleChangeTarget'); }
      }
      return target;
    },
    projectGrimoire(query, phase) {
      let players = query.players;
      const masked: InteractionRule[] = [];
      for (const rule of registry.all()) {
        const result = rule.hooks.grimoireProjection?.(ctx,{...query,players});
        if (result?.denied) {
          if (phase === 'request') applied(rule, 'grimoireDenied');
          return undefined;
        }
        if (result?.players) {
          if (phase === 'request' && result.players.some((p, i) => p.role === null && players[i]?.role != null)) masked.push(rule);
          players = result.players;
        }
      }
      // Rendering an existing authorization must never append another journal entry.
      for (const rule of masked) applied(rule, 'grimoireMasked');
      return players;
    },
    characterCandidates(query) {
      const available = new Set(ctx.scriptRoles.map(role => role.id));
      const candidates = new Set(query.candidates.filter(role => available.has(role)));
      const request = Object.freeze({purpose:query.purpose,candidates:Object.freeze([...candidates])});
      for (const rule of registry.all()) {
        const additions = rule.hooks.characterCandidates?.(ctx, request)?.filter(role => available.has(role) && !candidates.has(role)) ?? [];
        if (additions.length) {
          additions.forEach(role => candidates.add(role));
          applied(rule, 'characterCandidates');
        }
      }
      return Object.freeze([...candidates]);
    },
    forecastWakes() {
      const seats: number[] = [];
      for (const rule of registry.all()) {
        const result = rule.hooks.forecastWakes?.(ctx);
        if (result?.length) {
          seats.push(...result);
          applied(rule, 'wakePrediction');
        }
      }
      return Object.freeze([...new Set(seats)]);
    },
    async informationCandidates(query) {
      const seats: number[] = [];
      for (const rule of registry.all()) {
        const result = await rule.hooks.informationCandidates?.(ctx, query);
        if (result?.length) {
          seats.push(...result);
          applied(rule, 'informationCandidates');
        }
      }
      return Object.freeze([...new Set(seats)]);
    },
    retention(target) {
      let persistAfterSourceDeath = false;
      for (const rule of registry.all()) {
        if (rule.hooks.retention?.(ctx, target)?.persistAfterSourceDeath) {
          persistAfterSourceDeath = true;
          applied(rule, 'abilityRetention');
        }
      }
      return {persistAfterSourceDeath};
    },
    allowsSuccession(query) {
      let allowed = true;
      for (const rule of registry.all()) {
        if (rule.hooks.allowsSuccession?.(ctx, query) === false) {
          allowed = false;
          applied(rule, 'succession');
        }
      }
      return allowed;
    },
    allowsAlignmentChange(target, next) {
      let allowed = true;
      for (const rule of registry.all()) {
        if (rule.hooks.allowsAlignmentChange?.(roleChangePolicyContext(ctx), target, next) === false) {
          allowed = false;
          applied(rule, 'alignmentChange');
        }
      }
      return allowed;
    },
    async afterRoleChange(event) {
      const instance = ctx.abilityInstanceIdFor(event.target);
      for (const rule of registry.all()) {
        if (ctx.abilityInstanceIdFor(event.target) !== instance) break;
        if (await rule.hooks.onRoleChanged?.(ctx, event)) applied(rule, 'roleChange');
      }
    },
    async malfunctions() {
      const evidence: MalfunctionEvidence[] = [];
      for (const rule of registry.all()) {
        const result = await rule.hooks.malfunctions?.(ctx);
        if (result?.length) {
          evidence.push(...result);
          applied(rule, 'malfunctionEvidence');
        }
      }
      return Object.freeze(evidence);
    },
  };
}
