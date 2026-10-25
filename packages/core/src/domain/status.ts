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
 * 一层"病"什么时候失效：下一个黎明、下一个黄昏，或者一直不失效（撑到宿主
 * 把它摘掉，或者游戏结束）。
 *
 * "下一个"黎明/黄昏具体是哪一刻，归宿主的阶段状态机管；层里不存时间戳，
 * 所以那种每晚都要重新下一次的病，由能力自己负责续上。
 */
export type StatusExpiry = 'dawn' | 'dusk' | 'never';

/**
 * 对某个玩家下的一次"醉/毒"。
 *
 * 可能有好几个角色同时坑同一个座位，所以层是叠起来的：只要还有一种阵营的层
 * 还在，这个玩家就算有那种病；层数归零了，病才算好。
 */
export interface MaladyLayer {
  /**
   * 下手的是哪个座位；说书人代表某个角色下的时候是 null
   * （比如醉汉的开局配置、心上人被杀）。
   */
  readonly applierSeat: number | null;

  /**
   * 下手那一刻，下手人的阵营 —— "醉酒"还是"中毒"就靠它区分。
   *
   * 故意存成快照：蛇妖事后可能把阵营换掉，而这层病认的是"当初是谁下的"，
   * 不是"他现在是什么阵营"。
   */
  readonly applierAlignment: Alignment;

  /** 这层什么时候失效。 */
  readonly expires: StatusExpiry;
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
  /** 下手的是哪个座位；说书人代表角色下的时候是 null。 */
  readonly applierSeat: number | null;
  /**
   * 下手那一刻的阵营。病名是从它推出来的，不用另外传，所以好人下手不可能
   * 留下"中毒"层，反过来也一样。
   */
  readonly applierAlignment: Alignment;
  /** 新这一层什么时候失效。 */
  readonly expires: StatusExpiry;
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
    expires: application.expires,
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
 * 摘掉在这一刻（'dawn' 或 'dusk'）失效的层，并返回摘了几层；
 * 'never' 的层哪个转换都活得下来。
 *
 * 宿主会在阶段状态机里调它 —— 每个黎明、每个黄昏各一次。
 */
export function expireMaladies(player: Player, at: 'dawn' | 'dusk'): number {
  const before = player.status.layers.length;
  player.status.layers = player.status.layers.filter(
    (layer) => layer.expires !== at,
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
