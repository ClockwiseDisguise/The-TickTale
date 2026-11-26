import { findPlayer } from '../domain/game-state.js';
import { isAliveForRules } from '../domain/player.js';
import type { GameState } from '../domain/game-state.js';
import type { PublicClaim } from '../plugin/hooks.js';
import type { DayBus } from './day-bus.js';

/** 声明不合法：座位不存在 / 普通声明者是死者 / 猜测目标座位不存在。 */
export class PublicClaimError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PublicClaimError';
  }
}

export interface PublicClaimRequest {
  /** 发起声明的座位。 */
  readonly player: number;
  readonly claim: PublicClaim;
}

export interface PublicClaimDeps {
  readonly bus: DayBus;
}

/**
 * 提交一次白天公开声明（Architecture.md §5 / DemandDesign/05 §3）。
 *
 * core 不核对声明的角色与玩家真实角色是否匹配 —— 这正是公开声明的玩法：
 * 任何人都能声称自己是某个角色，只有真实角色的插件在 `onPublicClaim` 里
 * 认出自己时才产生效果。无论真假，事件都照常落公开条目、分发给所有存活
 * 角色，其他玩家无法从系统记录分辨真假。
 *
 * 宿主校验座位和结构；普通声明仍需存活，明确的猎手/月之子表演允许死者。
 * 真技能资格由插件判断，不能通过公共受理区别真假。
 * 声明文本与角色是否在本剧本里由插件自己判断。
 */
export async function submitPublicClaim(
  state: GameState,
  request: PublicClaimRequest,
  deps: PublicClaimDeps,
): Promise<void> {
  const player = findPlayer(state, request.player);
  if (!player) {
    throw new PublicClaimError(`no player occupies seat ${request.player}`);
  }
  if (!isAliveForRules(player) && request.claim.type !== 'slayer' && request.claim.type !== 'moonchild'
    && !(request.claim.type === 'custom' && request.claim.tag === 'klutz')) {
    throw new PublicClaimError(`seat ${player.seat} is dead and cannot make a public claim`);
  }

  if ((request.claim.type === 'slayer' || request.claim.type === 'moonchild')
    && (!findPlayer(state, request.claim.target) || !/^[A-Za-z0-9_-]{1,100}$/.test(request.claim.intentId))) {
    throw new PublicClaimError(`invalid ${request.claim.type} declaration`);
  }

  if (request.claim.type === 'roleGuess') {
    for (const guess of request.claim.guesses) {
      if (!findPlayer(state, guess.target.seat)) {
        throw new PublicClaimError(`no player occupies seat ${guess.target.seat}`);
      }
    }
  }

  await deps.bus.emit({
    type: 'publicClaim',
    player: { seat: player.seat, alive: player.alive },
    claim: request.claim,
  });
}
