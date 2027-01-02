import type { GameState } from '../domain/game-state.js';
import {
  canWakeAtNight,
  activeGrantedAbilities,
  grantedAbilityPresent,
  hasRetainedAbilityLink,
} from '../plugin/ability-presence.js';
import { STORYTELLER_SEAT, type GrantedAbility } from '../plugin/granted-ability.js';
import { syncTableAbilities } from '../plugin/table-abilities.js';
import type { AbilityInstanceId } from '../status/status-effects.js';
import { findPlayer, isFirstNight } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import type { RoleId } from '../domain/role.js';
import type { PlayerRef } from '../domain/player-ref.js';
import type { CharacterPlugin } from '../plugin/character-plugin.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import type { NightAction } from '../plugin/hooks.js';
import type { NightControl, NightInsertOptions } from './night-control.js';
import type { ScheduledAction } from './night-schedule.js';

/**
 * 夜晚调度出错：这次请求今晚做不到。
 *
 * 常见原因有三种：想插到一个已经过去的时段、夜晚已经结束还在改调度表、
 * 传进来的"行动"根本不是函数。插件可以捕获这个错误；房间层会像处理
 * 其他命令错误一样把它报出去。
 */
export class NightScheduleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NightScheduleError';
  }
}

/**
 * 一晚一份的"行动顺序表"。
 *
 * 每晚开局，宿主都会照玩家现在的真实角色把这张表重新铺一遍
 * （Architecture.md §4）。表里有两样东西：
 * - 今晚还没执行的动作；
 * - 一个"指针"，记住现在已经走到哪个时段 —— 插件想插入时，
 *   就用它判断那个时段是不是已经过去了。
 *
 * 执行时用 `takeNext` 一条条取出来跑。如果某个动作正在跑的时候又往表里
 * 插了动作、或删了动作，改动会立刻作用在剩下的表上。
 * 今晚一过这张表就作废，不会带到明天晚上。
 */
export interface NightProgress extends NightInsertOptions {
  readonly id: string;
  readonly night: number;
  readonly actorSeat: number;
  readonly roleId: RoleId;
  readonly order: number;
  readonly state: 'queued' | 'running' | 'completed' | 'skipped';
}
export interface NightScheduler {
  insertSystem(role: string, plan: import('../system/system-ability.js').SystemNightPlan, run: (groupId: string) => Promise<void>): void;
  /** 夜晚结束后变成 true，之后表就不能再改了。 */
  readonly closed: boolean;
  /** 最近取出的行动值，尚未取过行动时为负无穷。 */
  readonly currentOrder: number;

  /**
   * 取出下一条要执行的动作并把它从表里删掉。
   *
   * 排序规则：`order` 小的先跑；`order` 一样，先插进来的先跑。
   * 取完之后，"指针"会挪到这条动作的时段 —— 之后 `insert` 判断"时段是不是
   * 已经过去了"，看的就是这个指针。表空了就返回 `undefined`。
   *
   * 从排表到轮到他之间，拥有者可能已经死了：死者的条目在这里被跳过
   * （角色声明了 `actsWhileDead` 的除外）。跳过的条目照样推进指针 ——
   * 那个时段已经过去了。显式 `insert` 的条目同样受这条门控。
   */
  takeNext(): ScheduledAction | undefined;

  /** 看一眼今晚还剩哪些动作没跑（按执行顺序排好的快照）。 */
  pending(): readonly ScheduledAction[];

  /**
   * 给插件用的 `NightControl`，并且绑死在某个身份上：这批动作算哪个座位、
   * 算哪个角色的上下文。
   *
   * 为什么要绑身份？因为有些能力是"借"别人的动作来跑的。`insert` 会把
   * 这个身份写进新动作里，这样借来的动作拿到的是插入者的 `ctx.self`，
   * 保持真实能力来源与行动归属。
   *
   * `suppress` 则是把目标玩家还没执行的"本角色动作"从表里删掉。只删这一次，
   * 不留后遗症 —— 之后他换了角色，照样能正常排进去。
   */
  controlFor(seat: number, role: RoleId, granted?: GrantedAbility): NightControl;
  /** Enqueue upcoming night slot(s) for a newly granted ability while the night is running. */
  enqueueGranted?(grant: GrantedAbility): void;
  /** Remove pending night slot(s) for a revoked granted ability. */
  removeGranted?(id: AbilityInstanceId): void;

  /**
   * 玩家的死亡真值翻回存活后（复活），由宿主调用：按他现在的角色把
   * 今晚还没到的角色动作补回表里。
   *
   * 和 `suppress` 正好相反 —— 一个是删掉，一个是补回来。只补"还没到的
   * 时段"，和换角色补行动同一把尺子；已经过去就今晚不补，从下一晚起
   * 正常排。表里已经有一条该座位的待跑角色动作、目标其实还死着、角色
   * 今晚没有时段或钩子、表已封，这几种情况都当没调用。
   */
  awaken(target: PlayerRef): void;

  /**
   * 玩家在局中换了角色时，由宿主调用（Architecture.md §4）。
   *
   * 做两件事：
   * 1. 把这个座位今晚还没跑的动作都删掉 —— 旧角色的角色动作，和它经
   *    `insert` 加进来的动作都算；表要对得上他现在的角色；
   * 2. 看新角色的时段今晚还没到的话，补一条进去。如果今晚已经过了，
   *    就什么也不做，他从下一晚开始按新角色行动。
   *
   * 调用前请先改好 `Player.role`，这里读的是改完后的值。
   * 以后正式的"换角色"宿主 API（rules/role-change.ts）就是包这一层。
   */
  rescheduleAfterRoleChange(seat: number): void;

  /** 封表（今晚结束）。之后再 `insert` 会报错，`suppress` 直接忽略。 */
  close(): void;
}

interface PendingEntry {
  readonly action: ScheduledAction;
  /** 插入的先后序号：时段相同时，用它在两条动作之间分出先后。 */
  readonly seq: number;
}

/**
 * 造一个夜晚调度器，并把今晚的初始表铺好。
 *
 * 铺法：每个还活着的玩家，按他现在的角色占一个时段；声明了
 * `actsWhileDead` 的角色即使已经死了也照样占 —— "即使你已死亡"的能力
 * 仍在管线里（Architecture.md §4）。首夜读角色的 `firstNightOrder`，
 * 其他夜晚读 `order`。
 *
 * 有三种情况会被跳过：
 * - 这个角色今晚没有时段；
 * - 这个角色今晚没有对应的钩子；
 * - 注册表里根本没有这个角色。
 *
 * 没声明 `actsWhileDead` 的死者不走这张表，他们靠自己角色的 `onDeath`
 * 钩子行动（Architecture.md §4）。
 */
export function createNightScheduler(
  state: GameState,
  registry: CharacterRegistry,
  observe?: (progress: NightProgress) => void,
): NightScheduler {
  const firstNight = isFirstNight(state);
  const queue: PendingEntry[] = [];
  let nextSeq = 0;
  let cursor = Number.NEGATIVE_INFINITY;
  let closed = false;
  let active: PendingEntry | undefined;
  const report = (entry: PendingEntry, status: NightProgress['state']) => observe?.({
    id: `night:${state.dayNumber + 1}:${entry.seq}`, night: state.dayNumber + 1,
    actorSeat: entry.action.owner.seat, roleId: entry.action.role, order: entry.action.order, state: status,
    ...(entry.action.setup ? { setup: entry.action.setup } : {}),
  });

  const enqueue = (action: ScheduledAction): void => {
    // A planner may also offer the ordinary hook to cover mid-game acquisition.
    // Only suppress that exact duplicate, never distinct reactions at the same time.
    if (action.kind === 'inserted' && !action.setup && queue.some(({ action: other }) =>
      other.kind === 'role' && other.owner.seat === action.owner.seat && other.order === action.order
      && other.granted?.id === action.granted?.id && other.role === action.role && other.run === action.run)) return;
    const entry = { action, seq: nextSeq++ };
    queue.push(entry);
    report(entry, 'queued');
    queue.sort((a, b) => a.action.order - b.action.order || a.seq - b.seq);
  };

  /**
   * 换角时清掉这个座位今晚还没跑的条目。插入条目也算：`insert` 总是把
   * owner 绑成插入者自己的座位，所以它同样是旧角色能力派生的行动；
   * 角色没了，它就不该再跑。
   */
  const removeSeatEntries = (seat: number): void => {
    for (let i = queue.length - 1; i >= 0; i -= 1) {
      const entry = queue[i];
      if (entry && entry.action.kind !== 'system' && !entry.action.granted && entry.action.owner.seat === seat) {
        report(entry, 'skipped');
        queue.splice(i, 1);
      }
    }
  };

  /** 玩家此刻该不该在夜晚管线里：活着，或者角色声明了"即使已死亡"仍行动。 */
  const mayAct = (player: Player, _plugin: CharacterPlugin | undefined): boolean =>
    canWakeAtNight(state, registry, player);

  const enqueueGrantedEntry = (grant: GrantedAbility, allowImmediateFirstNight = false): void => {
    if (closed) return;
    if (!grantedAbilityPresent(state, registry, grant)) return;
    const plugin = registry.get(grant.role);
    if (!plugin) return;
    if (queue.some(entry => entry.action.kind === 'role' && entry.action.granted?.id === grant.id)) return;
    const ownerAlive = grant.seat === STORYTELLER_SEAT ? true : (findPlayer(state, grant.seat)?.alive ?? false);
    const gameSchedule = grant.seat === STORYTELLER_SEAT && grant.sourceRole && registry.get(grant.sourceRole)?.storytellerGrants;
    const followsGame = gameSchedule || grant.sourceRole && registry.get(grant.sourceRole)?.team === 'traveler';
    if (followsGame && firstNight && !plugin.hooks.onFirstNight) return;
    const useFirst = !grant.firstNightCompleted && !!plugin.hooks.onFirstNight && (!gameSchedule || firstNight || !plugin.hooks.onNight);
    const rawOrder = useFirst ? (plugin.firstNightOrder ?? plugin.order) : plugin.order;
    const run = useFirst ? plugin.hooks.onFirstNight : plugin.hooks.onNight;
    const resolve = plugin.hooks.onNightResolve;
    if (!run && !resolve) return;
    const order = rawOrder === undefined
      ? (allowImmediateFirstNight && cursor > Number.NEGATIVE_INFINITY ? cursor + 0.5 : undefined)
      : (allowImmediateFirstNight && useFirst && rawOrder <= cursor ? cursor + 0.5 : rawOrder);
    if (order === undefined || order <= cursor) return;
    enqueue({
      kind: 'role',
      order,
      owner: { seat: grant.seat, alive: ownerAlive },
      role: grant.role,
      granted: grant,
      ...(run ? { run } : {}),
      ...(resolve ? { resolve } : {}),
    });
  };

  const removeGranted = (id: AbilityInstanceId): void => {
    for (let i = queue.length - 1; i >= 0; i -= 1) {
      const entry = queue[i];
      if (entry && entry.action.granted?.id === id) {
        report(entry, 'skipped');
        queue.splice(i, 1);
      }
    }
  };

  for (const player of state.players) {
    const plugin = registry.get(player.role);
    if (!plugin || (!mayAct(player, plugin) && !hasRetainedAbilityLink(state, registry, player))) continue;
    const order = firstNight ? plugin.firstNightOrder : plugin.order;
    const run = firstNight ? plugin.hooks.onFirstNight : plugin.hooks.onNight;
    const resolve = plugin.hooks.onNightResolve;
    if (order === undefined || (!run && !resolve)) continue;
    enqueue({
      kind: 'role',
      order,
      owner: { seat: player.seat, alive: player.alive },
      role: player.role,
      ...(run ? { run } : {}),
      ...(resolve ? { resolve } : {}),
    });
  }

  syncTableAbilities(state, registry);
  for (const grant of activeGrantedAbilities(state, registry)) {
    enqueueGrantedEntry(grant, false);
  }

  /**
   * 按玩家当前角色补一条角色动作。只补"还没到的时段"：新时段必须严格
   * 晚于当前指针，否则正在跑的这个时段也算已经到点 —— 这样被换出这个
   * 时段的玩家，不会又用新角色动一次。
   */
  const enqueueRoleFor = (player: Player): void => {
    const plugin = registry.get(player.role);
    if (!plugin || (!mayAct(player, plugin) && !hasRetainedAbilityLink(state, registry, player))) return;
    const order = firstNight ? plugin.firstNightOrder : plugin.order;
    if (order === undefined || order <= cursor) return;
    const run = firstNight ? plugin.hooks.onFirstNight : plugin.hooks.onNight;
    const resolve = plugin.hooks.onNightResolve;
    if (!run && !resolve) return;
    enqueue({
      kind: 'role',
      order,
      owner: { seat: player.seat, alive: player.alive },
      role: player.role,
      ...(run ? { run } : {}),
      ...(resolve ? { resolve } : {}),
    });
  };

  const awaken: NightControl['awaken'] = (target, options) => {
    if (closed) return;
    const player = findPlayer(state, target.seat);
    if (!player || (!canWakeAtNight(state, registry, player) && !hasRetainedAbilityLink(state, registry, player))) return;
    // 一个座位今晚最多只该有一条待跑的角色条目；已经排着就别再补。
    const pending = queue.some(
      (entry) => entry.action.kind === 'role' && entry.action.owner.seat === player.seat,
    );
    for (const plan of options?.plans ?? []) {
      const order = plan.onRevival === 'immediate' ? cursor + 0.5 : plan.order;
      if (order <= cursor || queue.some(entry => entry.action.owner.seat === player.seat && entry.action.role === player.role
        && entry.action.order === order && entry.action.setup?.kind === plan.setup?.kind)) continue;
      enqueue({ kind: 'inserted', order, owner: { seat: player.seat, alive: player.alive }, role: player.role, run: plan.action,
        ...(plan.setup ? { setup: plan.setup } : {}) });
    }
    if (pending) return;
    const plugin = registry.get(player.role);
    if (options?.revived && !plugin?.hooks.onNight && plugin?.hooks.onFirstNight
      && (!firstNight || (plugin.firstNightOrder ?? Number.POSITIVE_INFINITY) <= cursor)) {
      enqueue({ kind: 'role', order: cursor + 0.5, owner: { seat: player.seat, alive: true }, role: player.role, run: plugin.hooks.onFirstNight });
      return;
    }
    enqueueRoleFor(player);
  };

  const controlFor = (seat: number, role: RoleId, granted?: GrantedAbility): NightControl => ({
    insert(action: NightAction, options: NightInsertOptions): void {
      if (closed) {
        throw new NightScheduleError(
          'tonight is over: insert must happen while the night is running',
        );
      }
      if (typeof action !== 'function') {
        throw new NightScheduleError('insert expects a night action function');
      }
      if (!Number.isFinite(options.order)) {
        throw new NightScheduleError(`insert order must be a finite number, got ${options.order}`);
      }
      if (options.ifPassed === 'immediate' && options.order < cursor) options = { ...options, order: cursor };
      if (options.order < cursor) {
        throw new NightScheduleError(
          `night slot ${options.order} has already passed (cursor at ${cursor})`,
        );
      }
      const isStoryteller = seat === STORYTELLER_SEAT && !!granted;
      const player = isStoryteller ? undefined : findPlayer(state, seat);
      if (!isStoryteller && !player) {
        throw new NightScheduleError(`unknown seat ${seat} cannot insert an action`);
      }
      enqueue({
        kind: 'inserted',
        order: options.order,
        ...(options.setup ? { setup: options.setup } : {}),
        owner: { seat, alive: player?.alive ?? true },
        role,
        ...(granted ? { granted } : {}),
        run: action,
      });
    },

    suppress(target: PlayerRef): void {
      if (closed) return;
      // 只删这一次，不留后遗症：目标玩家还剩哪条角色动作，就删哪条 ——
      // 一个座位今晚最多只有一条（表照当前角色重建，换角色时旧条目会先被
      // 摘掉），所以不用再区分是哪个角色。其他情况（他已经动过了、表里
      // 压根没有）都当作没调用 —— 这样他以后换角色还能正常排进来，
      // 被选中的玩家也还能被别的能力再次唤醒。
      const i = queue.findIndex(
        (entry) => entry.action.kind === 'role' && entry.action.owner.seat === target.seat,
      );
      if (i !== -1) { report(queue[i]!, 'skipped'); queue.splice(i, 1); }
    },

    suppressWake(target: PlayerRef, onlyRole?: string): void {
      if (closed) return;
      (state.nightWakeSuppressions ??= {})[target.seat] = state.dayNumber + 1;
      const index = queue.findIndex(
        (candidate) => candidate.action.kind === 'role' && candidate.action.owner.seat === target.seat && (!onlyRole || candidate.action.role === onlyRole),
      );
      const entry = queue[index];
      if (!entry?.action.run) return;
      queue[index] = { ...entry, action: { ...entry.action, wakeSuppressed: true } };
    },

    awaken,
  });

  const rescheduleAfterRoleChange = (seat: number): void => {
    if (closed) return;
    // 不管新角色今晚还能不能动，旧角色留下的待跑动作都已经过时了。
    removeSeatEntries(seat);
    const player = findPlayer(state, seat);
    if (!player) return;
    enqueueRoleFor(player);
  };

  return {
    get closed() {
      return closed;
    },
    get currentOrder() {
      return cursor;
    },

    takeNext(): ScheduledAction | undefined {
      if (active) { report(active, 'completed'); active = undefined; }
      for (let next = queue.shift(); next; next = queue.shift()) {
        cursor = next.action.order;
        if (next.action.kind === 'system') {
          active = next; report(next, 'running');
          return { ...next.action, id: `night:${state.dayNumber + 1}:${next.seq}` };
        }
        if (next.action.granted) {
          const liveGrant = state.grantedAbilities?.find(g => g.id === next.action.granted!.id);
          if (liveGrant && grantedAbilityPresent(state, registry, liveGrant)) {
            active = next; report(next, 'running');
            return { ...next.action, granted: liveGrant, id: `night:${state.dayNumber + 1}:${next.seq}` };
          }
          report(next, 'skipped');
          continue;
        }
        const player = findPlayer(state, next.action.owner.seat);
        if (player && player.role === next.action.role && mayAct(player, registry.get(next.action.role))) {
          active = next; report(next, 'running');
          return { ...next.action, id: `night:${state.dayNumber + 1}:${next.seq}` };
        }
        report(next, 'skipped');
      }
      return undefined;
    },

    pending(): readonly ScheduledAction[] {
      return queue.map((entry) => entry.action);
    },

    insertSystem(role, plan, run) {
      plan = {...plan,order:Math.max(plan.order,cursor)};
      if (closed || !Number.isFinite(plan.order) || plan.order < cursor) {
        throw new NightScheduleError('invalid system night slot');
      }
      if (!role.trim() || !plan.key.trim() || !findPlayer(state, plan.actorSeat) || typeof run !== 'function') {
        throw new NightScheduleError('invalid system night action');
      }
      enqueue({
        kind: 'system', role, owner: { seat: plan.actorSeat, alive: true }, order: plan.order,
        ...(plan.setup ? { setup: plan.setup } : {}), runSystem: run,
      });
    },
    controlFor,

    enqueueGranted: (grant) => enqueueGrantedEntry(grant, true),

    removeGranted,

    awaken,

    rescheduleAfterRoleChange,

    close(): void {
      if (active) { report(active, 'skipped'); active = undefined; }
      closed = true;
    },
  };
}
