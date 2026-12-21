import { activeAbilityBindings, hasRetainedAbility } from '../../plugin/ability-presence.js';
import type { GameState } from '../../domain/game-state.js';
import type { Player } from '../../domain/player.js';
import type { AbilityLostEvent, DeathEvent } from '../../plugin/hooks.js';
import { abilityIdentityFor } from '../../status/effect-runtime.js';
import type { DeathIntent } from '../death-intent.js';
import type { DeathResolverDeps } from '../death-resolver.js';

/**
 * Stage 4: the death-time abilities (Architecture.md §6 "阶段 4 的顺序"). The
 * deceased's own `onDeath` runs first — it learns of its death before anyone
 * reacts — then its `onAbilityLost` closes whatever the role left behind, then
 * the other players' `onOtherDeath` in seat order.
 *
 * `onAbilityLost` 是死亡之外换角色也走的那条收尾通道：死亡时由宿主自动
 * 调用，事件 `reason: 'death'`。它排在 `onDeath` 之后 —— 先让死者做完
 * "死亡时"能力，再收掉能力留下的持续效果（病层、保护、登记……）。
 *
 * The audience is the players alive when the death happened, snapshotted: an
 * audience member is notified even if a chain death takes them before their
 * turn, since the death they react to happened while they lived. The records
 * themselves stay live, so a context built for a since-dead member still reads
 * `alive: false`. Hooks submit chain deaths through `ctx.kill`, which re-enters
 * the pipeline; the snapshot's membership does not change mid-loop.
 *
 * 钩子交付真实上下文；可信插件决定醉毒或模拟模式下的选择、信息与效果。
 * 能力失效仍分发，以便插件按原 source identity 结束自己的持续效果。
 */
export async function runDeathTriggers(
  state: GameState,
  deps: DeathResolverDeps,
  intent: DeathIntent,
  target: Player,
): Promise<void> {
  const deceasedInstance = abilityIdentityFor(target).instanceId;
  const event: DeathEvent = {
    deceasedIdentity: Object.freeze({role:target.role,...(deps.registry.get(target.role) ? {team:deps.registry.get(target.role)!.team} : {})}),
    ...(intent.executionNominator ? {executionNominator:intent.executionNominator} : {}),
    player: { seat: target.seat, alive: false },
    tags: intent.tags,
    sourceSeat: intent.sourceSeat,
    ...(intent.sourceRole ? {sourceRole:intent.sourceRole} : {}),
    phase: state.phase,
  };

  const ownAbilities = activeAbilityBindings(state, deps.registry, deps, { seat: target.seat, allowDead: true });
  // A death-only wake would disclose the secret to its owner (e.g. Ravenkeeper).
  if (!intent.secret) for (const entry of ownAbilities) {
    const hook = entry.plugin.hooks.onDeath;
    if (hook) await hook(await entry.buildContext(), event);
  }

  const retained = hasRetainedAbility(state, deps.registry, target);
  if (!retained) {
    const lost: AbilityLostEvent = { reason: 'death' };
    // Primary onAbilityLost always runs even when silenced so the role can release its own lingering effects.
    const ownLost = deps.registry.get(target.role)?.hooks.onAbilityLost;
    if (ownLost) await ownLost(await deps.buildContext(target), lost);
    for (const entry of ownAbilities) {
      if (!entry.grant || entry.grant.persistAfterOwnerDeath) continue;
      const hook = entry.plugin.hooks.onAbilityLost;
      if (hook) await hook(await entry.buildContext(), lost);
    }
    if (deps.buildGrantedContext) {
      // Revoke abilities granted by the deceased unless they persist after granter death (e.g. Plague Doctor).
      const granterGrants = (state.grantedAbilities ?? []).filter(
        grant => grant.granter?.seat === target.seat && grant.granter.instanceId === deceasedInstance && !grant.persistAfterGranterDeath,
      );
      for (const grant of granterGrants) {
        const context = await deps.buildGrantedContext(grant);
        await context.revokeAbility!(grant.id, 'death');
      }
    }
  }

  // A secret death ends the deceased's ability but is not a death to other abilities.
  if (intent.secret) return;
  for (const entry of activeAbilityBindings(state, deps.registry, deps, { excludeSeat: target.seat })) {
    const listener = entry.plugin.hooks.onOtherDeath;
    if (listener) await listener(await entry.buildContext(), event);
  }
  for (const entry of activeAbilityBindings(state, deps.registry, deps, { excludeSeat: target.seat })) {
    const after = entry.plugin.hooks.onAfterDeathReactions;
    if (after) await after(await entry.buildContext(),event);
  }
}
