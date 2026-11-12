import { alivePlayers } from '../../domain/game-state.js';
import type { GameState } from '../../domain/game-state.js';
import { hasAnyMalady } from '../../domain/status.js';
import type { DeathIntent } from '../death-intent.js';
import type { PreventedDeath } from '../death-outcome.js';
import type { DeathResolverDeps } from '../death-resolver.js';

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
 * `onAbilityLost`. Dead players are never consulted.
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
 * 醉/毒的拥有者不被询问：这是不需要玩家选择的静默能力，按规则直接不生效
 * （茶艺师不保护、僧侣/旅店老板的保护也不生效、镇长不代死，
 * Architecture.md §7 唯一标准）。不询问也不建上下文——判词钩子里若调
 * `ctx.query.status`，会在说书人面前留下痕迹。
 */
export async function collectPreventions(
  state: GameState,
  deps: DeathResolverDeps,
  intent: DeathIntent,
): Promise<readonly PreventedDeath[]> {
  const preventions: PreventedDeath[] = [];
  const audience = alivePlayers(state);

  for (const player of audience) {
    const immunity = deps.registry.get(player.role)?.hooks.passive?.deathImmunity;
    if (!immunity || hasAnyMalady(player)) {
      continue;
    }
    const context = await deps.buildContext(player);
    if (await immunity(context, intent, state.phase)) {
      preventions.push({ player: { seat: player.seat, alive: player.alive }, plugin: player.role });
    }
  }

  return preventions;
}
