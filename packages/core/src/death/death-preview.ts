import { findPlayer } from '../domain/game-state.js';
import type { GameState } from '../domain/game-state.js';
import { abilityPresent, grantedAbilityPresent } from '../plugin/ability-presence.js';
import type { DeathIntent } from './death-intent.js';
import type { DeathResolverDeps } from './death-resolver.js';
import { isPiercing } from './stages/arbitrate.js';
import { collectDeathRestrictions } from './stages/collect-restriction.js';
import { protectionIntent } from './stages/collect-prevention.js';

export interface DeathPreview {
  readonly state: 'knownProtected' | 'knownUnprotected' | 'needsRuling';
  readonly reasons: readonly { readonly sourceSeat: number; readonly roleId: string }[];
  /** Compatibility with existing confirmation summaries; unknown is never a claimed save. */
  readonly protected: boolean;
}

/** Reads dedicated pure predicates only; never runs a real immunity or ruling hook. */
export async function previewDeath(state: GameState, deps: DeathResolverDeps, intent: DeathIntent): Promise<DeathPreview> {
  const target = findPlayer(state, intent.target.seat);
  if (!target?.alive && !target?.registeredAlive) return { state: 'knownUnprotected', reasons: [], protected: false };
  const restrictions = await collectDeathRestrictions(state, deps, intent);
  if (restrictions.length) return {
    state: 'knownProtected', protected: true,
    reasons: restrictions.map(restriction => ({ sourceSeat: restriction.player.seat, roleId: restriction.plugin })),
  };
  if (isPiercing(intent)) return { state: 'knownUnprotected', reasons: [], protected: false };
  intent = protectionIntent(intent);
  const reasons: { sourceSeat: number; roleId: string }[] = [];
  let needsRuling = false;
  for (const player of state.players) {
    if (!abilityPresent(state, deps.registry, player)
      && !(player.alive && deps.registry.get(player.role)?.hooks.passive?.persistentDeathImmunity)) continue;
    const hooks = deps.registry.get(player.role)?.hooks;
    if (!hooks) continue;
    if (hooks.passive?.deathPreview || hooks.passive?.deathImmunity || hooks.passive?.persistentDeathImmunity) {
      if (!hooks.passive.deathPreview) needsRuling = true;
      else {
        const result = hooks.passive.deathPreview(await deps.buildContext(player), intent, state.phase);
        if (result === 'needsRuling') needsRuling = true;
        else if (result === true) reasons.push({ sourceSeat: player.seat, roleId: player.role });
        else if (result !== false) throw new Error('death preview must return a synchronous verdict');
      }
    }
    if (hooks.onFirstLethal || hooks.onSubstituteDeath || hooks.onPreventDeath || (player.seat === target.seat && hooks.onWillDeath)) needsRuling = true;
  }
  if (deps.buildGrantedContext) {
    for (const grant of state.grantedAbilities ?? []) {
      const hooks = deps.registry.get(grant.role)?.hooks;
      if (!hooks) continue;
      if (!grantedAbilityPresent(state, deps.registry, grant) && !(grant.mode === 'actual' && hooks.passive?.persistentDeathImmunity
        && grantedAbilityPresent(state, deps.registry, grant, new Set(), true))) continue;
      if (hooks.passive?.deathPreview || hooks.passive?.deathImmunity || hooks.passive?.persistentDeathImmunity) {
        if (!hooks.passive.deathPreview) needsRuling = true;
        else {
          const result = hooks.passive.deathPreview(await deps.buildGrantedContext(grant), intent, state.phase);
          if (result === 'needsRuling') needsRuling = true;
          else if (result === true) reasons.push({ sourceSeat: grant.seat, roleId: grant.role });
          else if (result !== false) throw new Error('death preview must return a synchronous verdict');
        }
      }
      if (hooks.onFirstLethal || hooks.onSubstituteDeath || hooks.onPreventDeath || (grant.seat === target.seat && hooks.onWillDeath)) needsRuling = true;
    }
  }
  // A deterministic save already stops later discretionary prevention stages.
  const result = reasons.length ? 'knownProtected' : needsRuling ? 'needsRuling' : 'knownUnprotected';
  return { state: result, reasons, protected: result === 'knownProtected' };
}
