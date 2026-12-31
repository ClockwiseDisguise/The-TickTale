import type { Alignment, Team } from '../domain/alignment.js';
import type { GameId } from '../domain/ids.js';
import type { RoleId } from '../domain/role.js';
import type { SetupChoices, SetupScript, SetupSeat } from '../rules/setup.js';

/**
 * 开局设置：房间层在大厅里定好，随 `StartGameRequest` 一起交给引擎。
 *
 * `start()` 把它冻结成 `GameState.setup`（ProjectStructure.md §15-9），此后
 * 整局不变。目前只有投影层需要的旁观者可见性。
 */
export interface GameOptions {
  /** 旁观者可见性：`public` 仅公开信息，`storyteller` 全部真相。 */
  readonly spectatorVisibility: 'public' | 'storyteller';
}

/**
 * 开局座位：在 `SetupSeat` 之上补一个可选的初始阵营。
 *
 * `alignment` 省略时按角色所属团队填默认值（`initialAlignment`）。普通配置
 * 允许显式指定阵营，例如赏金猎人的邪恶镇民。全善良配置拒绝显式邪恶阵营。
 */
export interface StartGameSeat extends SetupSeat {
  readonly alignment?: Alignment;
}

/**
 * 引擎门面 `start()` 的入参（Architecture.md §9「引擎命令面与阶段推进」）。
 *
 * `script` / `seats` 同时满足 `SetupRequest`，房间层送来的这份请求可以直接
 * 交给 `validateSetup`；角色预设与随机分发仍归房间层，core 只做一次性校验
 * 与初始状态构造。
 */
export interface StartGameRequest {
  readonly table?: import('../table/participants.js').TableSetup;
  readonly gameId: GameId;
  readonly script: SetupScript;
  readonly seats: readonly StartGameSeat[];
  /** 预留一个延迟入场的爪牙名额，发牌时不绑定玩家。 */
  readonly reservedMinion?: RoleId;
  /** 教父等可选配置由宿主明确决定后随开局请求提交。 */
  readonly outsiderChoices?: ReadonlyMap<number, number>;
  /** 角色准备期值选择（酒鬼伪装等）；缺省时由 `onSetup` 现场提问。 */
  readonly setupChoices?: SetupChoices;
  readonly options: GameOptions;
}

/**
 * 开局阵营：显式给出的原样保留，否则按角色所属团队推导。
 *
 * 镇民 / 外来者 / 旅行者 / 传奇 → 善良，爪牙 / 恶魔 → 邪恶。这里只填默认值，
 * 不与角色团队做一致性校验；开局后阵营是独立真相，由换角与能力另行改写
 * （`domain/player.ts`）。
 */
export function initialAlignment(team: Team, explicit?: Alignment): Alignment {
  if (explicit !== undefined) {
    return explicit;
  }
  return defaultAlignment(team);
}

function defaultAlignment(team: Team): Alignment {
  switch (team) {
    case 'townsfolk':
    case 'outsider':
    case 'traveler':
    case 'fabled':
      return 'good';
    case 'minion':
    case 'demon':
      return 'evil';
  }
}
