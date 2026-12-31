import type { GameState } from '../domain/game-state.js';
import { enabledRules } from '../plugin/table-abilities.js';
import {
  abilityPresent,
  canWakeAtNight,
  activeGrantedAbilities,
  grantedAbilityPresent,
  hasRetainedAbilityLink,
} from '../plugin/ability-presence.js';
import type { GrantedAbility } from '../plugin/granted-ability.js';
import { findPlayer } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import type { RoleId } from '../domain/role.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import { abilityIdentityFor } from '../status/effect-runtime.js';
import type { NightContext } from './night-context.js';
import type { NightControl } from './night-control.js';
import type { NightScheduler } from './night-scheduler.js';
import { createNightScheduler } from './night-scheduler.js';

/**
 * 宿主交给"上下文构建器"的东西：一条调度项对应一份。
 *
 * 构建器拿它做出动作跑起来时用的 `NightContext`。至于完整的 PluginContext
 * （choose / registration / storyteller ……），那是引擎自己拼的，所以调度器和管线
 * 都不需要认识具体上下文长什么样。
 */
export interface NightContextRequest {
  readonly groupId?: string;
  /** 要行动的那个座位，从状态里现读出来的记录；说书人虚拟能力（seat = 0）时为虚拟占位记录。 */
  readonly owner: Player;
  /** When present, builds a NightContext for a decoupled GrantedAbility (may be seat 0). */
  readonly granted?: GrantedAbility;
  /**
   * 这个上下文是给哪个角色建的：也就是条目自己的角色。
   * 插件状态和 `ctx.self` 都按它来分。
   *
   * 插入的动作按插入者当时的角色建上下文；插入者在它开跑前换角色时，
   * 条目会被换角清理摘掉，不会跑到这里。
   */
  readonly role: RoleId;
  /** 第几夜（从 1 开始），照着真实时钟算。 */
  readonly nightNumber: number;
  /** 宿主侧的遥控器，会作为 `ctx.night` 交出去。 */
  readonly night: NightControl;
}

/**
 * 建出"一条调度项跑起来时用的上下文"。
 *
 * 只负责拼装。所有动作始终拿到真实上下文，由可信角色插件自行判断能力是否
 * 生效；`onNightResolve` 在夜醒之后重新构建上下文。
 */
export type NightContextBuilder = (
  request: NightContextRequest,
) => NightContext | Promise<NightContext>;

export interface NightPipelineDeps {
  /** Run an admitted interruption on this same writer, before advancing the scheduler. */
  readonly interrupt?: () => Promise<void> | undefined;
  readonly refreshSystems?: () => void;
  readonly registry: CharacterRegistry;
  readonly buildContext: NightContextBuilder;
  /**
   * 宿主已经建好的当晚调度器。宿主需要在夜晚期间拿到它（换角补排、说书人
   * 面板之类）时自己建好传进来；不传就由管线照当前角色现铺一张。
   */
  readonly scheduler?: NightScheduler;
}

/**
 * 跑一个夜晚。
 *
 * 先照玩家当前角色把调度表重建一遍，再问每个角色要不要为本夜补插行动
 * （`hooks.onNightSchedule`），最后按时段顺序一条条执行。执行过程中插件
 * 还能通过 `ctx.night` 插队或删条目，表会实时跟着变。
 * 表跑空、调度也关了，这个函数就结束。
 *
 * 排期钩子回答"谁本夜该被唤醒"。酒鬼即使永久醉酒，也要每夜按伪装角色
 * 被排进表；补插出来的行动本身仍以排期者身份运行，由角色明确选择模拟模式。
 *
 * 插件抛错会直接抛给调用方；调用方也会顺手把表封上，免得有人攥着遥控器
 * 留到明天。
 *
 * 死者不在管线里：调度器取条目时就按权威生死过滤（`actsWhileDead` 的角色
 * 除外），管线拿到什么跑什么。这里仍要每次现读玩家记录，因为建上下文用的
 * 是当下的真实记录，而死活与角色都可能在夜里变过。
 *
 * 角色的夜醒与结算独立：`suppressWake` 只跳过夜醒，结算仍占原时段。
 * 结算在夜醒之后现读角色与生死，再重建真实上下文。半夜结算死亡由死亡管道
 * 负责。
 */
export async function runNight(
  state: GameState,
  deps: NightPipelineDeps,
): Promise<void> {
  state.nightAwakened = [];
  const scheduler: NightScheduler =
    deps.scheduler ?? createNightScheduler(state, deps.registry);
  const nightNumber = state.dayNumber + 1;

  const virtualOwnerFor = (grant: GrantedAbility): Player => {
    const team = deps.registry.get(grant.role)?.team;
    return {
      seat: grant.seat,
      role: grant.role,
      alignment: team === 'minion' || team === 'demon' ? 'evil' : 'good',
      alive: true,
      votes: 0,
      status: { effects: [] },
    };
  };

  /**
   * 排期钩子在动作开跑前把本夜的补插动作放进表里。视图只给身份、玩家表、
   * 插件状态与夜序，不提供能力动词；执行行动另建真实上下文。
   */
  const schedulePlannedActions = async (): Promise<void> => {
    for (const player of state.players) {
      const plugin = deps.registry.get(player.role);
      if (!plugin) continue;
      if (!canWakeAtNight(state, deps.registry, player) && !hasRetainedAbilityLink(state, deps.registry, player)) continue;
      const planner = plugin.hooks.onNightSchedule;
      if (!planner) continue;

      const control = scheduler.controlFor(player.seat, player.role);
      const context = await deps.buildContext({
        owner: player,
        role: player.role,
        nightNumber,
        night: control,
      });
      const plans = planner({
        self: context.self, character: context.character, scriptRoles: context.scriptRoles,
        players: context.players,
        state: context.state,
        ability: context.ability,
        nightNumber,
      });
      for (const plan of plans ?? []) {
        control.insert(plan.action, plan);
      }
    }
    for (const grant of activeGrantedAbilities(state, deps.registry)) {
      const plugin = deps.registry.get(grant.role);
      const planner = plugin?.hooks.onNightSchedule;
      if (!planner) continue;
      const control = scheduler.controlFor(grant.seat, grant.role, grant);
      const owner = findPlayer(state, grant.seat) ?? virtualOwnerFor(grant);
      const context = await deps.buildContext({
        owner,
        granted: grant,
        role: grant.role,
        nightNumber,
        night: control,
      });
      const plans = planner({
        self: context.self, character: context.character, scriptRoles: context.scriptRoles,
        players: context.players,
        state: context.state,
        ability: context.ability,
        nightNumber,
      });
      for (const plan of plans ?? []) {
        control.insert(plan.action, plan);
      }
    }
  };

  try {
    await schedulePlannedActions();
    let attemptedExtraDeaths = false;
    while (state.status !== 'ended') {
      const interruption = deps.interrupt?.();
      if (interruption) { await interruption; continue; }
      deps.refreshSystems?.();
      const entry = scheduler.takeNext();
      // A new Demon may have no wake left. Resolve before closing the queue so death reactions can still run.
      if (!entry) {
        const source = state.arbitraryDeathSource;
        if (attemptedExtraDeaths || state.arbitraryDeathNight !== nightNumber || !source || source.extraDeathsResolved) break;
        attemptedExtraDeaths = true;
        const grant = state.grantedAbilities?.find(item => item.id === source.instanceId);
        // A temporary storyteller grant may already have expired. The context only supplies the
        // decision and death ports. The captured policy owns both attributions, even in that case.
        const owner = findPlayer(state, source.seat) ?? (grant ? virtualOwnerFor(grant) : state.players[0]);
        if (!owner) break;
        const role = grant?.role ?? owner.role;
        const context = await deps.buildContext({
          owner, role, nightNumber, ...(grant ? {granted: grant} : {}), night: scheduler.controlFor(owner.seat, role, grant),
        });
        await context.nightDeathPolicy.resolve();
        continue;
      }
      attemptedExtraDeaths = false;
      if (entry.kind === 'system') {
        await entry.runSystem?.(entry.id!);
        continue;
      }
      if (entry.granted) {
        const liveGrant = state.grantedAbilities?.find(g => g.id === entry!.granted!.id);
        if (liveGrant && grantedAbilityPresent(state, deps.registry, liveGrant)) {
          const control = scheduler.controlFor(liveGrant.seat, liveGrant.role, liveGrant);
          const owner = findPlayer(state, liveGrant.seat) ?? virtualOwnerFor(liveGrant);
          if (entry.run && !entry.wakeSuppressed) {
            const context = await deps.buildContext({
              ...(entry.id ? { groupId: entry.id } : {}),
              owner,
              granted: liveGrant,
              role: liveGrant.role,
              nightNumber,
              night: control,
            });
            if (deps.registry.get(liveGrant.role)?.team === 'demon') await context.nightDeathPolicy.resolve();
            const stillLive = state.grantedAbilities?.find(g => g.id === liveGrant.id);
            if (stillLive && grantedAbilityPresent(state, deps.registry, stillLive)) {
              await entry.run(context);
              if (entry.run === deps.registry.get(stillLive.role)?.hooks.onFirstNight) {
                state.grantedAbilities = state.grantedAbilities?.map(grant => grant.id === stillLive.id ? { ...grant, firstNightCompleted: true } : grant);
              }
            }
          }
          if (entry.kind === 'role' && entry.resolve) {
            const stillLive = state.grantedAbilities?.find(g => g.id === liveGrant.id);
            if (stillLive && grantedAbilityPresent(state, deps.registry, stillLive)) {
              const currentOwner = findPlayer(state, stillLive.seat) ?? virtualOwnerFor(stillLive);
              const context = await deps.buildContext({
                ...(entry.id ? { groupId: entry.id } : {}),
                owner: currentOwner,
                granted: stillLive,
                role: stillLive.role,
                nightNumber,
                night: control,
              });
              await entry.resolve(context, {
                nightNumber,
                wake: !entry.run ? 'none' : entry.wakeSuppressed ? 'suppressed' : 'completed',
              });
            }
          }
        }
        continue;
      }
      // 记录每次现读：从排好这条到现在，他可能已经死了，也可能换过角色。
      // 死者的条目已经在 takeNext 里被过滤掉了；换角时旧角色的待跑条目
      // （包括插入的）已由调度器摘掉。这里现读是为了让上下文拿到最新的
      // 真实记录，而上下文角色按条目自己的角色来建。
      const player = findPlayer(state, entry.owner.seat);
      if (
        player && player.role === entry.role &&
        canWakeAtNight(state, deps.registry, player)
      ) {
        // 座位定了就不会变，所以一定能找到人；这个分支只是让"万一找不到"
        // 的兜底路径别把指针跳过。
        const control = scheduler.controlFor(player.seat, entry.role);
        const instanceId = abilityIdentityFor(player, entry.role).instanceId;
        if (entry.run && !entry.wakeSuppressed) {
          const context = await deps.buildContext({
            ...(entry.id ? { groupId: entry.id } : {}),
            owner: player,
            role: entry.role,
            nightNumber,
            night: control,
          });
          if (deps.registry.get(entry.role)?.team === 'demon') await context.nightDeathPolicy.resolve();
          let wake = true;
          if (entry.kind === 'role') for (const rule of enabledRules(state, deps.registry)) {
            if (await rule.beforeWake?.(context) === false) { wake = false; break; }
          }
          if (wake && canWakeAtNight(state, deps.registry, player) && player.role === entry.role) await entry.run(context);
        }
        if (entry.kind === 'role' && entry.resolve) {
          const current = findPlayer(state, entry.owner.seat);
          if (
            current && current.role === entry.role &&
            abilityPresent(state, deps.registry, current) &&
            abilityIdentityFor(current, entry.role).instanceId === instanceId
          ) {
            const context = await deps.buildContext({
              ...(entry.id ? { groupId: entry.id } : {}),
              owner: current,
              role: entry.role,
              nightNumber,
              night: control,
            });
            await entry.resolve(context, {
              nightNumber,
              wake: !entry.run ? 'none' : entry.wakeSuppressed ? 'suppressed' : 'completed',
            });
          }
        }
      }
    }
  } finally {
    scheduler.close();
  }
}
