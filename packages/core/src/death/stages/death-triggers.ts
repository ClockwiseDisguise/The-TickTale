import { alivePlayers } from '../../domain/game-state.js';
import type { GameState } from '../../domain/game-state.js';
import type { Player } from '../../domain/player.js';
import type { DeathEvent } from '../../plugin/hooks.js';
import { applyStatusModifiers } from '../../status/apply-status-modifiers.js';
import type { DeathIntent } from '../death-intent.js';
import type { DeathResolverDeps } from '../death-resolver.js';

/**
 * Stage 4: the death-time abilities (Architecture.md §6 "阶段 4 的顺序"). The
 * deceased's own `onDeath` runs first — it learns of its death before anyone
 * reacts — then the other players' `onOtherDeath` in seat order.
 *
 * The audience is the players alive when the death happened, snapshotted: an
 * audience member is notified even if a chain death takes them before their
 * turn, since the death they react to happened while they lived. The records
 * themselves stay live, so a context built for a since-dead member still reads
 * `alive: false`. Hooks submit chain deaths through `ctx.kill`, which re-enters
 * the pipeline; the snapshot's membership does not change mid-loop.
 *
 * 钩子拿到的上下文先过状态修饰层（Architecture.md §7）：醉/毒的拥有者照常
 * 收到死亡通知，但 `learn` 说假话、`kill` / `protect` / `revive` 等效果静默
 * 失效 —— 能力没生效，玩家仍以为它生效了。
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
  };

  const own = deps.registry.get(target.role)?.hooks.onDeath;
  if (own) {
    await own(applyStatusModifiers(await deps.buildContext(target), target), event);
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
