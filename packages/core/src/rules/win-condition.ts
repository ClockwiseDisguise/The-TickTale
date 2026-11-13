import {recordGameEvent} from '../journal/index.js';
import type { GameState } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import type { GameVerdict, WinCheckTrigger } from '../plugin/hooks.js';
import type { PluginContext } from '../plugin/plugin-context.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';

export interface WinConditionDeps {
  readonly registry: CharacterRegistry;
  /**
   * 为一名玩家建出完整的 `PluginContext`，与其他执行器的构建器同型。
   * 交付真实上下文，由可信插件处理醉毒、模拟模式及角色规则例外。
   */
  readonly buildContext: (player: Player) => PluginContext | Promise<PluginContext>;
}

export interface WinConditionRequest {
  readonly trigger: WinCheckTrigger;
  /** 基础规则给出的初始结论；插件在它之上改写。 */
  readonly base?: GameVerdict | null;
}

export interface WinConditionOutcome {
  /** 本次判定被某个插件推迟（主谋）：不结束游戏。 */
  readonly deferred: boolean;
  /** 最终结论；没有结论或已推迟时为 null。 */
  readonly verdict: GameVerdict | null;
}

/**
 * 基础规则给出的胜负结论（Architecture.md §10）。
 *
 * 只认两条官方基础条件：恶魔全部死亡 → 善良；存活玩家不超过两人 → 邪恶。
 * 同时成立时善良优先（DemandDesign/06 §1.2）。旅行者尚未进入 core
 * （Architecture.md §11-4），这里的存活人数按全体计。
 *
 * 座位表里一个恶魔都没有时（自定义剧本）不触发"恶魔全灭"，否则开局即结束。
 * 角色未注册的座位不参与恶魔统计 —— 引擎应当在开局校验角色全部注册。
 */
export function baseWinVerdict(
  state: GameState,
  registry: CharacterRegistry,
): GameVerdict | null {
  const alive = state.players.filter((player) => player.alive);
  const demons = state.players.filter(
    (player) => registry.get(player.role)?.team === 'demon',
  );

  if (demons.length > 0 && demons.every((demon) => !demon.alive)) {
    return { winner: 'good', reason: 'all-demons-dead' };
  }
  if (alive.length <= 2) {
    return { winner: 'evil', reason: 'two-players-left' };
  }
  return null;
}

/**
 * 链式胜负判定（Architecture.md §10）：基础结论起头，按座位序把当前结论
 * 交给每个声明了 `hooks.winCondition` 的角色，插件可以原样保留（`null`）、
 * 改写（返回新结论）或推迟（`'defer'`，立即终止本次判定）。
 *
 * 死者照常询问：胜负条件常常是"我死了"触发的，插件靠自己的 `ctx.state`
 * 判断。醉毒拥有者也会被询问；是否给出判词由插件决定（Architecture.md §7）。
 *
 * 插件的明确结论就是最终裁定：基础规则内部的善良优先已算好，这里不再拿
 * "善良优先"覆盖插件结果 —— 否则异端分子的对调会被引擎翻回去。
 *
 * 插件抛错原样上抛，与其他执行器一致；房间层当命令错误报出去。
 */
export async function evaluateWinCondition(
  state: GameState,
  deps: WinConditionDeps,
  request: WinConditionRequest,
): Promise<WinConditionOutcome> {
  let current = request.base ?? null;

  for (const player of state.players) {
    const evaluate = deps.registry.get(player.role)?.hooks.winCondition;
    if (!evaluate) {
      continue;
    }
    const verdict = await evaluate(await deps.buildContext(player), {
      trigger: request.trigger,
      current,
    });
    if (verdict === 'defer') {
      return { deferred: true, verdict: null };
    }
    if (verdict !== null) {
      recordGameEvent(state,{audience:{kind:'truth'},actorSeat:player.seat,event:{type:'rule.applied',abilityKey:'winCondition',role:player.role,rule:verdict.reason,winner:verdict.winner}});
      current = verdict;
    }
  }

  return { deferred: false, verdict: current };
}
