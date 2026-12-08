import { activeGrantedAbilities, isAbilitySilenced } from '../../plugin/ability-presence.js';
import type { GameState } from '../../domain/game-state.js';
import type { Player } from '../../domain/player.js';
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
 * 可信角色总是收到真实上下文，自行判断醉毒或模拟能力是否生效。
 */
export async function runWillDeath(
  state: GameState,
  deps: DeathResolverDeps,
  intent: DeathIntent,
  target: Player,
): Promise<PreventedDeath | null> {
  const hook = deps.registry.get(target.role)?.hooks.onWillDeath;
  if (hook && !isAbilitySilenced(state, deps.registry, target.seat, target.role)) {
    const handled = await hook(await deps.buildContext(target), intent, state.phase);
    if (handled) {
      return { player: { seat: target.seat, alive: target.alive }, plugin: target.role };
    }
  }

  if (deps.buildGrantedContext) {
    for (const grant of activeGrantedAbilities(state, deps.registry, { seat: target.seat })) {
      const grantedHook = deps.registry.get(grant.role)?.hooks.onWillDeath;
      if (!grantedHook) continue;
      if (await grantedHook(await deps.buildGrantedContext(grant), intent, state.phase)) {
        return { player: { seat: target.seat, alive: target.alive }, plugin: grant.role };
      }
    }
  }

  return null;
}
