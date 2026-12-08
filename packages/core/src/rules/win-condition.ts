import {recordGameEvent} from '../journal/index.js';
import type { GameState } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import { activeGrantedAbilities, isAbilitySilenced } from '../plugin/ability-presence.js';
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
  for (const player of state.players) {
    if (isAbilitySilenced(state, deps.registry, player.seat, player.role)) continue;
    const claim = deps.registry.get(player.role)?.hooks.winClaim;
    if (!claim) continue;
    const verdict = await claim(await deps.buildContext(player), {trigger:request.trigger,current:request.base ?? null});
    if (verdict) {
      claims.push(verdict);
      recordGameEvent(state,{audience:{kind:'truth'},actorSeat:player.seat,event:{type:'rule.applied',abilityKey:'winClaim',role:player.role,rule:verdict.reason,winner:verdict.winner}});
    }
  }
  const grantedForWin = deps.buildGrantedContext
    ? activeGrantedAbilities(state, deps.registry, { allowDead: true })
    : [];
  if (deps.buildGrantedContext) {
    for (const grant of grantedForWin) {
      const claim = deps.registry.get(grant.role)?.hooks.winClaim;
      if (!claim) continue;
      const verdict = await claim(await deps.buildGrantedContext(grant), { trigger: request.trigger, current: request.base ?? null });
      if (verdict) {
        claims.push(verdict);
        recordGameEvent(state, { audience: { kind: 'truth' }, ...(grant.seat > 0 ? { actorSeat: grant.seat } : {}), event: { type: 'rule.applied', abilityKey: 'winClaim', role: grant.role, rule: verdict.reason, winner: verdict.winner } });
      }
    }
  }
  // Character abilities override base conditions; simultaneous ability wins favor good.
  // Stable reasons avoid making the reported result depend on seat traversal order.
  claims.sort((a,b) => (a.winner === b.winner ? a.reason.localeCompare(b.reason) : a.winner === 'good' ? -1 : 1));
  let current = claims[0] ?? request.base ?? null;

  for (const player of state.players) {
    if (isAbilitySilenced(state, deps.registry, player.seat, player.role)) continue;
    const evaluate = deps.registry.get(player.role)?.hooks.winCondition;
    if (!evaluate) {
      continue;
    }
    const verdict = await evaluate(await deps.buildContext(player), {
      trigger: request.trigger,
      current,
      ...(claims.length ? {abilityClaim:true} : {}),
    });
    if (verdict === 'defer') {
      return { deferred: true, verdict: null };
    }
    if (verdict !== null) {
      recordGameEvent(state,{audience:{kind:'truth'},actorSeat:player.seat,event:{type:'rule.applied',abilityKey:'winCondition',role:player.role,rule:verdict.reason,winner:verdict.winner}});
      current = verdict;
    }
  }

  if (deps.buildGrantedContext) {
    for (const grant of grantedForWin) {
      const evaluate = deps.registry.get(grant.role)?.hooks.winCondition;
      if (!evaluate) continue;
      const verdict = await evaluate(await deps.buildGrantedContext(grant), {
        trigger: request.trigger,
        current,
        ...(claims.length ? { abilityClaim: true } : {}),
      });
      if (verdict === 'defer') {
        return { deferred: true, verdict: null };
      }
      if (verdict !== null) {
        recordGameEvent(state, { audience: { kind: 'truth' }, ...(grant.seat > 0 ? { actorSeat: grant.seat } : {}), event: { type: 'rule.applied', abilityKey: 'winCondition', role: grant.role, rule: verdict.reason, winner: verdict.winner } });
        current = verdict;
      }
    }
  }

  if (current) {
    for (const stage of ['winTransform', 'onFinalVerdict'] as const) {
      for (const player of state.players) {
        if (isAbilitySilenced(state, deps.registry, player.seat, player.role)) continue;
        const hook = deps.registry.get(player.role)?.hooks[stage];
        if (hook) {
          const before = JSON.stringify(current);
          current = await hook(await deps.buildContext(player), current);
          if (JSON.stringify(current) !== before) recordGameEvent(state, { audience: { kind: 'truth' }, actorSeat: player.seat,
            event: { type: 'rule.applied', abilityKey: stage, role: player.role, rule: current.reason, winner: current.winner } });
        }
      }
      if (deps.buildGrantedContext) for (const grant of grantedForWin) {
        const hook = deps.registry.get(grant.role)?.hooks[stage];
        if (hook) {
          const before = JSON.stringify(current);
          current = await hook(await deps.buildGrantedContext(grant), current);
          if (JSON.stringify(current) !== before) recordGameEvent(state, { audience: { kind: 'truth' }, ...(grant.seat > 0 ? { actorSeat: grant.seat } : {}),
            event: { type: 'rule.applied', abilityKey: stage, role: grant.role, rule: current.reason, winner: current.winner } });
        }
      }
    }
    if (current.playerVerdicts && Object.entries(current.playerVerdicts).some(([seat, verdict]) =>
      !state.players.some(player => player.seat === Number(seat)) || !['win', 'lose'].includes(verdict))) {
      throw new Error('invalid individual verdict');
    }
  }
  return { deferred: false, verdict: current };
}
