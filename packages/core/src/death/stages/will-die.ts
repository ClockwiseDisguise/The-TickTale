import type { GameState } from '../../domain/game-state.js';
import type { Player } from '../../domain/player.js';
import { hasAnyMalady } from '../../domain/status.js';
import type { DeathIntent } from '../death-intent.js';
import type { PreventedDeath } from '../death-outcome.js';
import type { DeathResolverDeps } from '../death-resolver.js';

/**
 * "我即将死亡"的收尾询问（Architecture.md §6）：只问**死者自己的**角色插件。
 *
 * 位置在阶段 2 之后——仲裁为 `prevented` 时根本不会走到这里，所以保护类
 * `passive.deathImmunity` 天然优先；`pierce` 意图由调用方跳过（"即使有任何
 * 原因不死也照样死"），这里不再判标签。钩子返回 true 表示死亡已被替代/
 * 处理掉，由调用方记入 `preventedBy`；替死意图经 `ctx.kill` 提交，作为本次
 * 结算的连锁递归走完整管道。
 *
 * 醉/毒的拥有者不被询问：与阶段 1 同一条静默判词规则，不建上下文。
 */
export async function runWillDeath(
  state: GameState,
  deps: DeathResolverDeps,
  intent: DeathIntent,
  target: Player,
): Promise<PreventedDeath | null> {
  const hook = deps.registry.get(target.role)?.hooks.onWillDeath;
  if (!hook || hasAnyMalady(target)) {
    return null;
  }

  const plugin = target.role;
  const handled = await hook(await deps.buildContext(target), intent, state.phase);
  return handled
    ? { player: { seat: target.seat, alive: target.alive }, plugin }
    : null;
}
