import type { PluginContext } from '../plugin/plugin-context.js';
import type { InteractionContext, InteractionRegistry, InteractionRule, MalfunctionEvidence } from './types.js';

/** Each policy owns its lifecycle; retained and simulated abilities need different gates. */
export function createInteractionContext(
  ctx: PluginContext,
  registry: InteractionRegistry,
  applied: (rule: InteractionRule, stage: string) => void = () => {},
): InteractionContext {
  return {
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
