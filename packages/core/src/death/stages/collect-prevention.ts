import { abilityPresent, grantedAbilityPresent } from '../../plugin/ability-presence.js';
import { STORYTELLER_SEAT } from '../../plugin/granted-ability.js';
import { findPlayer } from '../../domain/game-state.js';
import type { GameState } from '../../domain/game-state.js';
import type { DeathIntent } from '../death-intent.js';
import type { PreventedDeath } from '../death-outcome.js';
import type { DeathResolverDeps } from '../death-resolver.js';

/** Some non-Demon kills are still harmful Demon effects for shields such as the Monk's. */
export function protectionIntent(intent: DeathIntent): DeathIntent {
  return intent.demonEffect && !intent.tags.includes('demon-ability')
    ? { ...intent, tags: [...intent.tags, 'demon-ability'] } : intent;
}

/**
 * Stage 1: every alive player whose plugin declares `passive.deathImmunity` is
 * asked whether this intent fails to kill its target (Architecture.md §6). The
 * hook runs on its owner's own context — the owner judges `(ctx.self,
 * intent.target, intent.tags, phase)` itself, so a Soldier checks that the
 * target is itself and the tags carry `demon-ability`, while a Tea Lady checks
 * that the target is her protected neighbor. A Monk or Innkeeper checks whether
 * the target is in the set it recorded in `ctx.state` during tonight's action:
 * protection has no central table and no stored expiry — the plugin that set
 * it owns its lifetime and clears it in `onDawn` / `onDusk` /
 * `onAbilityLost`. Dead players with an explicitly retained ability are consulted too.
 *
 * The audience is snapshotted: players alive when collection begins are asked
 * even if a chain death takes them before their turn (records stay live, so a
 * since-dead owner's context still reads `alive: false`). This stage only
 * collects pure predicates and must stay free of side effects: a prevention
 * that needs to act — the Mayor-style redirect — lives in `onWillDeath`
 * (stage 2.5), which runs after arbitration and only for the dying player.
 *
 * Piercing intents are consulted here too, exactly like any other: stage 2
 * voids their verdict instead, keeping the consultation indistinguishable
 * from an honored immunity (Architecture.md §6).
 *
 * 醉毒拥有者同样被询问；可信插件判断保护是否生效，并在失效时避免
 * 开启无关裁定或提交替死效果（Architecture.md §7）。
 */
export async function collectPreventions(
  state: GameState,
  deps: DeathResolverDeps,
  intent: DeathIntent,
): Promise<readonly PreventedDeath[]> {
  intent = protectionIntent(intent);
  const preventions: PreventedDeath[] = [];
  const audience = state.players.filter(player => abilityPresent(state, deps.registry, player)
    || player.alive && deps.registry.get(player.role)?.hooks.passive?.persistentDeathImmunity);

  for (const player of audience) {
    const passive = deps.registry.get(player.role)?.hooks.passive;
    if (!passive?.deathImmunity && !passive?.persistentDeathImmunity) {
      continue;
    }
    const context = await deps.buildContext(player);
    if (abilityPresent(state, deps.registry, player) && await passive.deathImmunity?.(context, intent, state.phase)
      || await passive.persistentDeathImmunity?.(context, intent, state.phase)) {
      preventions.push({ player: { seat: player.seat, alive: player.alive }, plugin: player.role });
    }
  }

  if (deps.buildGrantedContext) {
    for (const grant of state.grantedAbilities ?? []) {
      const passive = deps.registry.get(grant.role)?.hooks.passive;
      const ordinary = grantedAbilityPresent(state, deps.registry, grant);
      const persistent = grant.mode === 'actual' && !!passive?.persistentDeathImmunity
        && grantedAbilityPresent(state, deps.registry, grant, new Set(), true);
      if (!passive || !ordinary && !persistent) continue;
      const context = await deps.buildGrantedContext(grant);
      if (ordinary && await passive.deathImmunity?.(context, intent, state.phase)
        || persistent && await passive.persistentDeathImmunity?.(context, intent, state.phase)) {
        const alive = grant.seat === STORYTELLER_SEAT ? true : (findPlayer(state, grant.seat)?.alive ?? false);
        preventions.push({ player: { seat: grant.seat, alive }, plugin: grant.role });
      }
    }
  }

  return preventions;
}
