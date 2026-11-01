import { alivePlayers } from '../../domain/game-state.js';
import type { GameState } from '../../domain/game-state.js';
import type { Player } from '../../domain/player.js';
import type { AbilityLostEvent, DeathEvent } from '../../plugin/hooks.js';
import { applyStatusModifiers } from '../../status/apply-status-modifiers.js';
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
 * 钩子拿到的上下文先过状态修饰层（Architecture.md §7）：醉/毒的拥有者照常
 * 收到死亡通知与能力失效通知，但 `learn` 说假话、`kill` / `revive` 等效果
 * 静默失效 —— 能力没生效，玩家仍以为它生效了。清理用的
 * `releaseMalady` / `log` 是记账，照常生效。
 */
export async function runDeathTriggers(
  state: GameState,
  deps: DeathResolverDeps,
  intent: DeathIntent,
  target: Player,
): Promise<void> {
  const event: DeathEvent = {
    player: { seat: target.seat, alive: false },
    tags: intent.tags,
    sourceSeat: intent.sourceSeat,
    phase: state.phase,
  };

  const own = deps.registry.get(target.role)?.hooks;
  if (own?.onDeath) {
    await own.onDeath(applyStatusModifiers(await deps.buildContext(target), target), event);
  }

  if (own?.onAbilityLost) {
    const lost: AbilityLostEvent = { reason: 'death' };
    await own.onAbilityLost(
      applyStatusModifiers(await deps.buildContext(target), target),
      lost,
    );
  }

  const audience = alivePlayers(state).filter((player) => player.seat !== target.seat);
  for (const other of audience) {
    const listener = deps.registry.get(other.role)?.hooks.onOtherDeath;
    if (!listener) {
      continue;
    }
    await listener(applyStatusModifiers(await deps.buildContext(other), other), event);
  }
}
