import type { Alignment } from './alignment.js';
import type { Player } from './player.js';

/**
 * 能力文案里会提到的两种"病"。
 *
 * 醉酒和中毒其实是同一套机制 —— 能力失效、给的信息被换掉
 * （Architecture.md §7）。叫什么名字哪儿也不存：它跟着"下手的那个人的阵营"
 * 走，所以"醉酒"和"中毒"的唯一区别就是谁下的手（好人下的是醉酒，
 * 坏人下的是中毒）。
 */
export type Malady = 'drunk' | 'poisoned';

/**
 * 对某个玩家下的一次"醉/毒"。
 *
 * 可能有好几个角色同时坑同一个座位，所以层是叠起来的：只要还有一种阵营的层
 * 还在，这个玩家就算有那种病；层数归零了，病才算好。
 *
 * 层不存失效时机 —— 这层病活多久，由下手的一方自己管：时间型的在宿主分发
 * 的 `onDawn` / `onDusk` 钩子里自己摘，事件型的在自己收到钩子事件时摘，
 * 能力失效（死亡或换角色）时就在 `onAbilityLost` 里摘干净（死亡由死亡管道
 * 自动调用；说书人代施的层归宿主管）。那种每晚都要重新下一次的病，由能力
 * 自己负责续上。
 */
export interface MaladyLayer {
  /**
   * 下手的是哪个座位；说书人代表某个角色下的时候是 null。
   * null 是宿主专用路径，插件下的层一律记自己的座位，保住"谁下谁摘"。
   */
  readonly applierSeat: number | null;

  /**
   * 下手那一刻，下手人的阵营 —— "醉酒"还是"中毒"就靠它区分。
   *
   * 故意存成快照：蛇妖事后可能把阵营换掉，而这层病认的是"当初是谁下的"，
   * 不是"他现在是什么阵营"。
   */
  readonly applierAlignment: Alignment;
}

/**
 * 每个座位的真实"病"记录，挂在 `Player.status` 上。
 *
 * 只存层；他到底算不算醉/中没中毒，是 `hasMalady` / `statusOf` 现推的。
 * 层数不会小于零：层只会被追加或过滤掉，没有任何删除路径能把它减成负数 ——
 * 本来就是空的，再删、再清，都等于没动。
 *
 * "保护"不算在这里面 —— 它是死亡管道的输入（Architecture.md §6/§7），
 * 不是这儿的层。
 */
export interface StatusState {
  /** 在房间那条串行命令队列背后就地修改。 */
  layers: MaladyLayer[];
}

/**
 * 查状态时关于一个玩家的回答：活着没 + 两种病。这是 `ctx.query.status`
 * 最终给出来的样子，也是状态应答者拿到的那份真相 —— 当然，登记后的答案可能
 * 跟它不一样。
 */
export interface PlayerStatus {
  readonly alive: boolean;
  readonly drunk: boolean;
  readonly poisoned: boolean;
}

/** 好人下的是醉酒，坏人下的是中毒。 */
export function maladyFor(applierAlignment: Alignment): Malady {
  return applierAlignment === 'good' ? 'drunk' : 'poisoned';
}

/** `maladyFor` 的反向：这个病名对应哪个阵营下的层。 */
export function maladyAlignment(malady: Malady): Alignment {
  return malady === 'drunk' ? 'good' : 'evil';
}

/**
 * 这个玩家现在有没有这种病：只要还有一种对应阵营的层就算有。
 * 好几个人叠了好几层也一样 —— 最后一层没了，病才算好。
 */
export function hasMalady(player: Player, malady: Malady): boolean {
  const alignment = maladyAlignment(malady);
  return player.status.layers.some((layer) => layer.applierAlignment === alignment);
}

/** 这个玩家身上有没有任意一种病（醉或毒）。 */
export function hasAnyMalady(player: Player): boolean {
  return hasMalady(player, 'drunk') || hasMalady(player, 'poisoned');
}

/** 一个座位的真实状态，还没套任何登记规则。 */
export function statusOf(player: Player): PlayerStatus {
  return {
    alive: player.alive,
    drunk: hasMalady(player, 'drunk'),
    poisoned: hasMalady(player, 'poisoned'),
  };
}

/** 交给 `applyMalady` 的一次"下病"请求。 */
export interface MaladyApplication {
  /** 下手的是哪个座位；说书人代下为 null（宿主专用路径）。 */
  readonly applierSeat: number | null;
  /**
   * 下手那一刻的阵营。病名是从它推出来的，不用另外传，所以好人下手不可能
   * 留下"中毒"层，反过来也一样。
   */
  readonly applierAlignment: Alignment;
}

/**
 * 给这个玩家加一层病。
 *
 * 层是跨下手人叠的：只要还有层在，病就在；归零了才算好。所以调用方应该
 * 只摘掉自己那层，别一上来就把整个状态清空。
 */
export function applyMalady(
  player: Player,
  application: MaladyApplication,
): MaladyLayer {
  const layer: MaladyLayer = {
    applierSeat: application.applierSeat,
    applierAlignment: application.applierAlignment,
  };
  player.status.layers.push(layer);
  return layer;
}

/**
 * 把某个座位下的所有层摘掉（null = 说书人下的），并返回摘了几层。
 *
 * 只结束这个人自己下的层 —— 别人下的层还在，病就还在。
 */
export function removeMaladiesByApplier(
  player: Player,
  applierSeat: number | null,
): number {
  const before = player.status.layers.length;
  player.status.layers = player.status.layers.filter(
    (layer) => layer.applierSeat !== applierSeat,
  );
  return before - player.status.layers.length;
}

/**
 * 按层本身摘掉这一层 —— `applyMalady` 返回的层对象就是 handle。
 *
 * 用来只摘自己下的某一层：同一角色两个能力各下一层、活法不一样，按施加者
 * 全摘就分不开了。认的是引用相等 —— handle 不是从 `applyMalady` 拿来的
 * （自己拼一个长得像的），或者早就摘过了，都等于没动，返回 0。
 */
export function removeMalady(player: Player, layer: MaladyLayer): number {
  const before = player.status.layers.length;
  player.status.layers = player.status.layers.filter(
    (present) => present !== layer,
  );
  return before - player.status.layers.length;
}

/**
 * 直接清空病层，不管是谁下的 —— "净化"那种路子。
 *
 * 带病名就清掉这个病的所有层（谁下的都算、什么时限都算）；不带就把整个
 * 记录清空。返回清掉了几层。
 *
 * 跟别的删除一样，层数不会小于零：本来就是空的，清了也没东西可清。
 */
export function clearMaladies(player: Player, malady?: Malady): number {
  const before = player.status.layers.length;
  if (malady === undefined) {
    player.status.layers = [];
  } else {
    const alignment = maladyAlignment(malady);
    player.status.layers = player.status.layers.filter(
      (layer) => layer.applierAlignment !== alignment,
    );
  }
  return before - player.status.layers.length;
}
