import {
  CommandError, DecisionGatewayError, NominationError, PhaseTransitionError, PublicClaimError,
} from '@ticktale/core';
import { RoomError } from './errors.js';

const COMMAND_ACTOR = / can only be dispatched by (?:the storyteller|a player)$/;
const COMMAND_DAY_ONLY = / can only be dispatched during daytime, got /;
const COMMAND_DAY_ENDED = / cannot be dispatched after the day has ended$/;
const COMMAND_GAME_ENDED = /^cannot dispatch .+ after the game has ended$/;
const COMMAND_NO_SEAT = /^no player occupies seat /;

const NOMINATION_ALREADY = / has already (?:nominated|been nominated) today$/;
const NOMINATION_DEAD = / is dead and cannot nominate$/;

const PHASE_GAME_ENDED = / cannot change phase after the game has ended$/;

const CLAIM_DEAD = / is dead and cannot make a public claim$/;

/**
 * core 的命令面错误不带稳定码，房间层是它们唯一的协议出口
 * （Architecture.md §9「错误契约」：`day/`、`death/` 与插件的错误原样上抛，
 * 由房间层统一按命令错误处理）。这里只翻译可预期的命令失败；插件、循环与
 * 阶段机的内部错误原样上抛，由宿主按 internal-error 处理。
 */
export function toRoomCommandError(cause: unknown, type: string): unknown {
  if (cause instanceof CommandError) {
    const message = cause.message;
    if (COMMAND_GAME_ENDED.test(message)) return new RoomError('game-ended', message);
    if (COMMAND_DAY_ONLY.test(message)) return new RoomError('wrong-phase', message);
    if (COMMAND_DAY_ENDED.test(message)) return new RoomError('day-ended', message);
    if (COMMAND_ACTOR.test(message)) return new RoomError('command-not-allowed', message);
    if (COMMAND_NO_SEAT.test(message)) {
      return new RoomError(type === 'nominate' ? 'invalid-nomination' : 'invalid-game-command', message);
    }
    return new RoomError('invalid-game-command', message);
  }
  if (cause instanceof NominationError) {
    if (NOMINATION_ALREADY.test(cause.message)) return new RoomError('already-nominated', cause.message);
    if (NOMINATION_DEAD.test(cause.message)) return new RoomError('nominator-dead', cause.message);
    return new RoomError('invalid-nomination', cause.message);
  }
  if (cause instanceof PublicClaimError) {
    return new RoomError(
      CLAIM_DEAD.test(cause.message) ? 'command-not-allowed' : 'invalid-game-command',
      cause.message,
    );
  }
  if (cause instanceof PhaseTransitionError) {
    return new RoomError(PHASE_GAME_ENDED.test(cause.message) ? 'game-ended' : 'wrong-phase', cause.message);
  }
  return cause;
}

/** 网关的答案门槛失败带 `cause`；查无此决策通常已被房间层预先挡下。 */
export function toRoomDecisionError(cause: unknown): unknown {
  if (!(cause instanceof DecisionGatewayError)) return cause;
  return new RoomError(cause.cause === undefined ? 'decision-not-found' : 'invalid-decision-answer', cause.message);
}
