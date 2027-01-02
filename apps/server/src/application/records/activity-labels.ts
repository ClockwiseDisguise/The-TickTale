import type { ClientRequest, GameDto, SimulationOperation, SimulationState } from '@ticktale/protocol';

// 只接受明确的手动写入。快照、消息历史、重连与回放不延长游客明细的展示时间。
const manual = new Set<ClientRequest['type']>([
  'room.create', 'room.join', 'room.leave', 'room.close', 'room.abort',
  'room.sit', 'room.stand', 'room.assignSeat', 'room.removeFromSeat',
  'room.transferHost', 'room.transferStoryteller', 'room.chooseStoryteller', 'room.kick',
  'room.ban', 'room.unban', 'room.rename', 'room.setKey',
  'room.setVisibility', 'room.setSeatCount', 'room.setDeliveryDelay', 'room.setAiSpeech',
  'room.addAiAtSeat', 'room.clearAiSeats', 'room.fillAiSeats', 'room.setAiPersona',
  'room.addSeat', 'room.removeSeat', 'room.setScript', 'room.tableAction',
  'room.setTime', 'room.setRoutineConfirmation', 'decision.answer', 'decision.abandon',
  'vote.advance', 'storyteller.control', 'storyteller.retry', 'grimoire.open',
  'grimoire.close', 'grimoire.finish', 'chat.send', 'game.start',
  'game.command', 'vote.set',
]);
export function isManualRequest(request: ClientRequest) {
  return manual.has(request.type);
}

const moves = new Set<ClientRequest['type']>([
  'game.command', 'decision.answer', 'decision.abandon', 'vote.set', 'vote.advance', 'room.tableAction', 'grimoire.finish',
]);
export function isMove(request: ClientRequest) {
  return moves.has(request.type);
}
export function isMoveOperation(op: SimulationOperation) {
  return 'request' in op ? isMove(op.request)
    : ['finishVote', 'group', 'progress', 'undo'].includes(op.type);
}

export function isManualOperation(operation: SimulationOperation) {
  switch (operation.type) {
    case 'request': case 'act': return isManualRequest(operation.request);
    case 'finishVote': case 'prepare': case 'rename': case 'group': case 'progress':
    case 'undo': case 'restart': case 'lock': case 'unlock': return true;
    default: return false;
  }
}

// 引擎在天亮时增加 dayNumber。首夜为 0，第 1 天之后的夜晚为 1。
export function roundLabel(day: number, phase: 'day' | 'night') {
  return phase === 'night' ? '第 ' + (day + 1) + ' 夜' : '第 ' + Math.max(day, 1) + ' 天';
}
export function gameRound(game: GameDto) {
  if (game.operation === 'enterNight') return roundLabel(game.dayNumber, 'night');
  return game.lifecycle === 'ready' ? '待入夜' : roundLabel(game.dayNumber, game.phase);
}
export function phaseLabel(state: SimulationState, fallback: string) {
  const game = state.snapshot.game;
  if (!game) return fallback;
  const phase = gameRound(game);
  if (game.operation === 'enterNight' || game.lifecycle === 'ready') return phase;
  const stage = game.phase === 'day' && game.dayStage ? ({
    chat: '讨论', nominations: '提名', debate: '辩论', vote: '投票', execution: '处决', complete: '白天结束',
  } as Record<string, string>)[game.dayStage] : undefined;
  return game.lifecycle === 'ended' ? phase : [phase, stage].filter(Boolean).join(' · ');
}
