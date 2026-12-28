import {recordGameEvent} from '../journal/index.js';
import type { GameState } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import { activeAbilityBindings } from '../plugin/ability-presence.js';
import { demonPlayers } from './demon-presence.js';
import type { GrantedAbility } from '../plugin/granted-ability.js';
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
  readonly buildGrantedContext?: (grant: GrantedAbility) => PluginContext | Promise<PluginContext>;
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
  const demons = demonPlayers(state, registry);

  if (demons.length > 0 && demons.every((demon) => !demon.alive)) {
    return { winner: 'good', reason: 'all-demons-dead' };
  }
  if (alive.length <= 2) {
    return { winner: 'evil', reason: 'two-players-left' };
  }
  return null;
}

/**
 * First aggregate independent `winClaim` results. Character claims override the
 * base result; simultaneous character victories favor good. Then `winCondition`
 * receives the resolved result for constraints, transforms or deferral.
 *
 * 死者照常询问：胜负条件常常是"我死了"触发的，插件靠自己的 `ctx.state`
 * 判断。醉毒拥有者也会被询问；是否给出判词由插件决定（Architecture.md §7）。
 *
 * A transform is final: do not reapply good-priority after this second phase.
 *
 * 插件抛错原样上抛，与其他执行器一致；房间层当命令错误报出去。
 */
export async function evaluateWinCondition(
  state: GameState,
  deps: WinConditionDeps,
  request: WinConditionRequest,
): Promise<WinConditionOutcome> {
  const claims: GameVerdict[] = [];
  const privateReasons = new Set<string>();
  const abilities = activeAbilityBindings(state, deps.registry, deps, { allowDead: true });
  const constraints = [...abilities];
  for (const player of state.players) {
    const plugin = deps.registry.get(player.role);
    if (!plugin?.winConditionWhileInactive || constraints.some(entry=>entry.player===player)) continue;
    constraints.push({seat:player.seat,role:player.role,alive:player.alive,plugin,player,buildContext:()=>deps.buildContext(player)});
  }
  if (deps.buildGrantedContext) for (const grant of state.grantedAbilities ?? []) {
    const plugin = deps.registry.get(grant.role);
    if (grant.mode !== 'actual' || !plugin?.winConditionWhileInactive || constraints.some(entry=>entry.grant?.id===grant.id)) continue;
    if (grant.seat !== 0 && !state.players.some(player=>player.seat===grant.seat)) continue;
    constraints.push({seat:grant.seat,role:grant.role,alive:grant.seat===0 || !!state.players.find(player=>player.seat===grant.seat)?.alive,plugin,grant,buildContext:()=>deps.buildGrantedContext!(grant)});
  }
  for (const entry of abilities) {
    const claim = entry.plugin.hooks.winClaim;
    if (!claim) continue;
    const verdict = await claim(await entry.buildContext(), { trigger: request.trigger, current: request.base ?? null });
    if (verdict) {
      if (entry.grant?.maskedBy) privateReasons.add(verdict.reason);
      claims.push(verdict);
      recordGameEvent(state, { audience: { kind: 'truth' }, ...(entry.seat > 0 ? { actorSeat: entry.seat } : {}), event: { type: 'rule.applied', abilityKey: 'winClaim', role: entry.role, rule: verdict.reason, winner: verdict.winner } });
    }
  }
  // Character abilities override base conditions; simultaneous ability wins favor good.
  // Stable reasons avoid making the reported result depend on seat traversal order.
  claims.sort((a,b) => (a.winner === b.winner ? a.reason.localeCompare(b.reason) : a.winner === 'good' ? -1 : 1));
  let current = claims[0] ?? request.base ?? null;

  for (const entry of constraints) {
    const evaluate = entry.plugin.hooks.winCondition;
    if (!evaluate) continue;
    const verdict = await evaluate(await entry.buildContext(), {
      trigger: request.trigger,
      current,
      ...(claims.length ? { abilityClaim: true } : {}),
    });
    if (verdict === 'defer') {
      return { deferred: true, verdict: null };
    }
    if (verdict !== null) {
      if (entry.grant?.maskedBy) privateReasons.add(verdict.reason);
      recordGameEvent(state, { audience: { kind: 'truth' }, ...(entry.seat > 0 ? { actorSeat: entry.seat } : {}), event: { type: 'rule.applied', abilityKey: 'winCondition', role: entry.role, rule: verdict.reason, winner: verdict.winner } });
      current = verdict;
    }
  }

  if (current) {
    for (const stage of ['winTransform', 'onFinalVerdict'] as const) {
      for (const entry of abilities) {
        const hook = entry.plugin.hooks[stage];
        if (!hook) continue;
        const before = JSON.stringify(current);
        const oldReason = current.reason;
        current = await hook(await entry.buildContext(), current);
        if (entry.grant?.maskedBy && current.reason !== oldReason) privateReasons.add(current.reason);
        if (JSON.stringify(current) !== before) recordGameEvent(state, { audience: { kind: 'truth' }, ...(entry.seat > 0 ? { actorSeat: entry.seat } : {}),
          event: { type: 'rule.applied', abilityKey: stage, role: entry.role, rule: current.reason, winner: current.winner } });
      }
    }
    if (current.playerVerdicts && Object.entries(current.playerVerdicts).some(([seat, verdict]) =>
      !state.players.some(player => player.seat === Number(seat)) || !['win', 'lose'].includes(verdict))) {
      throw new Error('invalid individual verdict');
    }
  }
  // Keep exact reasons through arbitration. Only the published result uses a neutral reason.
  return { deferred: false, verdict: current && privateReasons.has(current.reason)
    ? { ...current, reason: 'ability-triggered' } : current };
}
