import type { Alignment } from './alignment.js';
import type { RoleId } from './role.js';
import type { StatusState } from './status.js';

/**
 * 一个座位的完整记录，里面写的是真的，只有服务端能看到。
 *
 * 真实角色和真实阵营只存在这里：插件拿到的只是不带真相的 `PlayerRef`，
 * 玩家看到的内容是按人分别投影出来的。所以这两个字段千万别从契约层漏出去。
 *
 * 座位号就是这个玩家整局的身份 —— 唯一、开局定死、永不重排
 * （ProjectStructure.md §15 约束 9）。局中换人只是房间层把账号和座位
 * 重新绑一下，这条记录根本不知道"账号"这回事。
 *
 * 这里故意没写 `extends PlayerRef`：这条记录是要被改的（可变状态），
 * 而它的每个字段在结构上刚好都能塞进那个接口。
 */
export interface Player {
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

  /** 死亡管道真正执行死亡时才清掉；死了的人也还留在名单里。 */
  alive: boolean;

  /**
   * Malady layers currently held (drunk / poisoned, Architecture.md §7).
   * Only layers are stored — the drunk/poisoned verdict derives through
   * `hasMalady` / `statusOf`, and status queries from abilities go through
   * the asked player's plugin (hooks.onStatusQuery), never through this
   * record directly.
   */
  status: StatusState;
}
