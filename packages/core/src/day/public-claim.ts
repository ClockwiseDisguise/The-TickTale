import { findPlayer } from '../domain/game-state.js';
import { isAliveForRules } from '../domain/player.js';
import type { GameState } from '../domain/game-state.js';
import type { PublicClaim } from '../plugin/hooks.js';
import type { DayBus } from './day-bus.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import { declarationQuota, isPubliclyAlive, resolveDayDeclaration } from './abilities.js';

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
  /** Transport envelope identifier; legacy payload identifiers remain supported. */
  readonly intentId?: string;
}

export interface PublicClaimDeps {
  readonly statementTruth?: boolean;
  readonly bus: DayBus;
  readonly registry?: CharacterRegistry;
}

/**
 * 提交一次白天公开声明（Architecture.md §5 / DemandDesign/05 §3）。
 *
 * core 不核对声明的角色与玩家真实角色是否匹配 —— 这正是公开声明的玩法：
 * 任何人都能声称自己是某个角色，只有真实角色的插件在 `onPublicClaim` 里
 * 认出自己时才产生效果。无论真假，事件都照常落公开条目、分发给所有存活
 * 角色，其他玩家无法从系统记录分辨真假。
 *
 * 宿主校验座位、结构和公开行动策略；真正的能力资格由插件判断。
 * 真技能资格由插件判断，不能通过公共受理区别真假。
 * 声明文本与角色是否在本剧本里由插件自己判断。
 */
export async function submitPublicClaim(
  state: GameState,
  request: PublicClaimRequest,
  deps: PublicClaimDeps,
): Promise<void> {
  validatePublicClaim(state, request, deps.registry);
  const player = findPlayer(state, request.player)!;
  await deps.bus.emit({
    type: 'publicClaim',
    player: { seat: player.seat, alive: isAliveForRules(player) },
    claim: request.claim,
    ...(deps.statementTruth !== undefined ? { statementTruth: deps.statementTruth } : {}),
  });
}

export function validatePublicClaim(state: GameState, request: PublicClaimRequest, registry?: CharacterRegistry): void {
  const player = findPlayer(state, request.player);
  if (!player) {
    throw new PublicClaimError(`no player occupies seat ${request.player}`);
  }
  if (request.intentId !== undefined && (typeof request.intentId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(request.intentId))) throw new PublicClaimError('invalid declaration intentId');
  const definition = registry ? resolveDayDeclaration(registry, request.claim) : undefined;
  if (definition?.nomination === 'nominee') {
    const nomination = state.dayState.acceptedNomination;
    if (!nomination || nomination.votingStarted || nomination.nominee !== player.seat) {
      throw new PublicClaimError('declaration requires the current nomination nominee before voting');
    }
  }
  if (!isPubliclyAlive(state, player.seat) && !definition?.allowDead) {
    throw new PublicClaimError(`seat ${player.seat} is dead and cannot make a public claim`);
  }

  if ('target' in request.claim && !findPlayer(state, request.claim.target)) {
    throw new PublicClaimError(`no player occupies seat ${request.claim.target}`);
  }
  if ('intentId' in request.claim && (typeof request.claim.intentId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(request.claim.intentId))) {
    throw new PublicClaimError('invalid declaration intentId');
  }
  if ('guesses' in request.claim) {
    for (const guess of request.claim.guesses) {
      if (!findPlayer(state, guess.target.seat)) {
        throw new PublicClaimError(`no player occupies seat ${guess.target.seat}`);
      }
    }
  }
  if (registry && definition?.quota?.scope === 'execution') {
    const quota = declarationQuota(definition, request.claim, state);
    if (quota.execution === undefined) throw new PublicClaimError('请在处决后、入夜前声明');
    let used = 0;
    for (let index = state.journal.entries.length - 1; index >= 0; index--) {
      const { seq, event } = state.journal.entries[index]!;
      if (seq <= quota.execution) break;
      if (event.type !== 'public.claim' || event.seat !== player.seat) continue;
      const claim = event.claim;
      const target = ({ seat }: { seat: number }) => ({ seat, alive: isPubliclyAlive(state, seat) });
      const previous: PublicClaim = claim.type === 'roleGuess'
        ? { ...claim, guesses: claim.guesses.map(guess => ({ role: guess.role, target: target(guess.target) })) }
        : claim.type === 'teamGuess'
          ? { ...claim, guesses: claim.guesses.map(guess => ({ team: guess.team, target: target(guess.target) })) }
          : claim;
      const policy = resolveDayDeclaration(registry, previous);
      if (policy.quota?.scope === 'execution' && policy.quota.key === quota.key) used += declarationQuota(policy, previous).units;
    }
    if (used + quota.units > quota.limit) throw new PublicClaimError('本次处决后的声明次数已用完');
  }
  definition?.validate?.(request.claim, (seat, condition) => !!findPlayer(state, seat)
    && (condition !== 'living' || isPubliclyAlive(state, seat)));
}
