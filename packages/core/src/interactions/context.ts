import type { PluginContext } from '../plugin/plugin-context.js';
import type { InteractionContext, InteractionRegistry, InteractionRule, MalfunctionEvidence } from './types.js';

/** Each policy owns its lifecycle; retained and simulated abilities need different gates. */
export function createInteractionContext(
  ctx: PluginContext,
  registry: InteractionRegistry,
  applied: (rule: InteractionRule, stage: string) => void = () => {},
): InteractionContext {
  return {
    allowsRoleChange(target, nextRole) {
      for (const rule of registry.all()) if (rule.hooks.allowsRoleChange?.(ctx, target, nextRole) === false) { applied(rule, 'roleChangeConstraint'); return false; }
      return true;
    },
    allowsDuplicateRole(query) {
      for (const rule of registry.all()) if (rule.hooks.allowsDuplicateRole?.(ctx, query)) { applied(rule, 'duplicateRole'); return true; }
      return false;
    },
    async onExecution(event) { for (const rule of registry.all()) await rule.hooks.onExecution?.(ctx, event); },
    playerChoiceCandidates(query) {
      let candidates = query.candidates;
      for (const rule of registry.all()) { const result = rule.hooks.playerChoiceCandidates?.(ctx, { ...query, candidates }); if (result) { candidates = result; applied(rule, 'playerChoiceCandidates'); } }
      return candidates;
    },
    validatePlayerChoice(targets) {
      return registry.all().every(rule => rule.hooks.validatePlayerChoice?.(ctx, targets) !== false);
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
    qualifiesDeath(query) {
      for (const rule of registry.all()) if (rule.hooks.qualifiesDeath?.(ctx, query)) { applied(rule, 'qualifiesDeath'); return true; }
      return false;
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
    projectGrimoire(query) {
      let players = query.players;
      for (const rule of registry.all()) {
        const result = rule.hooks.grimoireProjection?.(ctx,{...query,players});
        if (result?.denied) return undefined;
        if (result?.players) players = result.players;
      }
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
        if (rule.hooks.allowsAlignmentChange?.(ctx, target, next) === false) {
          allowed = false;
          applied(rule, 'alignmentChange');
        }
      }
      return allowed;
    },
    async afterRoleChange(event) {
      for (const rule of registry.all()) {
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
