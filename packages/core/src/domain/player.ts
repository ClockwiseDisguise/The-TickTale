import type { Alignment } from './alignment.js';
import type { RoleId } from './role.js';
import type { StatusState } from './status.js';

/**
 * 活人一侧的可用票数哨兵。
 *
 * 不用 `Infinity`：`GameState` 要能原样过 `JSON.stringify`，而 `Infinity`
 * 会被序列化成 `null`，读回来票数语义就丢了。99999 远大于一局里可能出现的
 * 计票数，语义上等同无限；死亡管道授予的一次性死人票仍然是 1。
 */
export const UNLIMITED_VOTES = 99999;

export function isAliveForRules(player: Player): boolean {
  return player.alive ? !player.registeredDead : player.registeredAlive === true;
}

/**
 * 一个座位的完整记录，里面写的是真的，只有服务端能看到。
 *
 * 可信插件经 `ctx.self` / `ctx.players` 读取真实角色、阵营与状态；
 * 玩家只收到按查看者裁剪的投影，不能把内部快照直接送到客户端。
 *
 * 座位号就是这个玩家整局的身份 —— 唯一、开局定死、永不重排
 * （ProjectStructure.md §15 约束 9）。局中换人只是房间层把账号和座位
 * 重新绑一下，这条记录根本不知道"账号"这回事。
 *
 * 这里故意没写 `extends PlayerRef`：这条记录是要被改的（可变状态），
 * 而它的每个字段在结构上刚好都能塞进那个接口。
 */
export interface Player {
  /** 规则与公开生死可表现死亡，但能力及胜负仍保留真实存活。 */
  registeredDead?: boolean;
  /** 已真实死亡，仍按活人参与公开流程与他人的能力查询。 */
  registeredAlive?: boolean;
  /** 公开状态保持，特殊生死登记可随来源暂时失效。 */
  registeredAliveBy?: {seat:number; role:string; instance:string; townsfolkOnly?:boolean};
  /** 座位号，从 1 开始。这就是玩家在局内的身份。 */
  readonly seat: number;

  /**
   * 现在的真实角色。
   *
   * 像蛇妖、麻脸巫婆这种能换角色的能力，会在局中把它改掉。按
   * Architecture.md §4，只要新角色的夜晚时段今晚还没过，宿主就会把他的
   * 夜晚动作重新排一遍。
   */
  role: RoleId;

  /**
   * 现在的真实阵营。
   *
   * 单独存一份，不从角色推出来：旅行者的阵营是按人定的，而且换角色也可能
   * 把阵营一起翻过来（蛇妖和恶魔互换时，阵营也跟着换）。
   */
  alignment: Alignment;

  /** 死亡管道真正执行死亡时才清掉，复活时翻回 true；死了的人也还留在名单里。 */
  alive: boolean;

  /**
   * 还剩多少可用票（Architecture.md §5"死人票"）。
   *
   * 活人一侧是 `UNLIMITED_VOTES`：想投就投，不设上限。死亡管道落实死亡时置为
   * 1 —— 一次死亡获得一张一次性死人票，票被计数（指针经过定格、票在账）
   * 时才消耗，撤销不消耗，消耗逻辑归 `day/voting.ts`。复活时翻回
   * `UNLIMITED_VOTES`，跟 `alive` 对称翻转；死人票的授予只发生在死亡管道这一处，
   * 所以"复活后再死重新获得"自动成立。
   */
  votes: number;

  /**
   * 真实状态效果、能力 incarnation 与兼容的旧病层（Architecture.md §7）。
   * `statusOf` 推导实际醉毒；暂停与结束的效果不贡献状态。
   * 插件可直接读真实状态，登记查询另走 `onStatusRegistration`。
   */
  status: StatusState;
}
