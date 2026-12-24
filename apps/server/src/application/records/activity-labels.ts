import { publicError } from '@ticktale/communication';
import type { ClientRequest, GameDto, SimulationOperation, SimulationState } from '@ticktale/protocol';

// 只解释已知命令，禁止把自由文本、身份、凭证和原始操作参数带入管理记录。
const roomActions = new Map<string, string>([
  ['room.create', '创建房间'], ['room.join', '加入房间'], ['room.leave', '离开房间'], ['room.close', '解散房间'],
  ['room.sit', '入座'], ['room.stand', '离座'], ['room.assignSeat', '安排座位'], ['room.removeFromSeat', '移出座位'],
  ['room.transferHost', '转让房主'], ['room.transferStoryteller', '交接说书人'], ['room.chooseStoryteller', '选择说书人'],
  ['room.kick', '移出成员'], ['room.ban', '禁止加入'], ['room.unban', '解除禁入'], ['room.rename', '修改房名'],
  ['room.setKey', '修改房间口令'], ['room.setVisibility', '修改观看权限'], ['room.setSeatCount', '调整席位数'],
  ['room.setDeliveryDelay', '修改发送延迟'], ['room.setAiSpeech', '修改 AI 发言设置'], ['room.addAiAtSeat', '添加 AI'],
  ['room.clearAiSeats', '清空 AI 席位'], ['room.fillAiSeats', '填充 AI 席位'], ['room.setAiPersona', '调整 AI 人格'],
  ['room.addSeat', '增加席位'], ['room.removeSeat', '移除席位'], ['room.setScript', '选择剧本'],
  ['room.setRolePreset', '调整角色预设'], ['room.setTime', '调整计时'], ['room.setRoutineConfirmation', '修改确认方式'],
  ['decision.answer', '提交决策'], ['decision.abandon', '跳过决策'], ['vote.advance', '确认当前席位的票'],
  ['storyteller.control', '切换说书方式'], ['storyteller.retry', '重试说书人操作'],
  ['grimoire.open', '打开魔典展示'], ['grimoire.close', '收起魔典展示'], ['grimoire.finish', '结束魔典展示'], ['chat.send', '发送消息'],
]);
const commands = new Map<string, string>([
  ['enterNight', '进入夜晚'], ['enterDay', '天亮'], ['endDay', '结束白天'], ['nominations', '开放提名'],
  ['endNominations', '结束提名'], ['execute', '结算处决'], ['lastCall', '最后征集提名'], ['extend', '延长时间'],
  ['startVote', '开始投票'], ['reviewDeclaration', '裁定声明'], ['publicClaim', '公开声明'],
  ['judgeMadness', '裁定疯狂'], ['privateVisit', '申请私聊'], ['recordPhraseTrigger', '记录触发'],
  ['useStorytellerAbility', '使用说书人能力'], ['groupChoiceClock', '设置集体选择计时'],
]);
export function requestLabel(request: ClientRequest): string | undefined {
  if (request.type === 'game.start') return '发牌成功';
  if (request.type === 'vote.set') {
    const { votes, raised, useDeadVote } = request.payload;
    return (raised ?? (votes ?? 0) > 0) ? '举手 ' + (votes ?? 1) + ' 票' + (useDeadVote ? '（死亡票）' : '') : '放下手';
  }
  if (request.type === 'game.command') {
    const cmd = request.payload.command;
    switch (cmd.type) {
      case 'nominate': return '提名 ' + cmd.nominee + ' 号';
      case 'storytellerKill': return '说书人裁定 ' + cmd.target + ' 号死亡';
      case 'forceEnd': return '手动判定' + (cmd.winner === 'good' ? '善良' : '邪恶') + '获胜';
      default: return commands.get(cmd.type);
    }
  }
  return roomActions.get(request.type);
}

export function storyLabel(operation: SimulationOperation): string | undefined {
  switch (operation.type) {
    case 'request': case 'act': {
      const label = requestLabel(operation.request);
      return label && (operation.type === 'act' ? operation.seat + ' 号 · ' : '') + label;
    }
    case 'finishVote': return '批量计票 · 从第 ' + (operation.expectedCursor + 1) + ' 席开始，调整 ' + operation.changes.length + ' 次举手';
    case 'prepare': return '设置剧本与开局配置';
    case 'rename': return '修改席位名称';
    case 'group': return '提交集体选择 · ' + operation.answers.length + ' 项';
    case 'progress': return '推进游戏阶段';
    case 'restart': return '重新准备';
    case 'lock': return '锁定魔典';
    case 'unlock': return '解锁魔典';
    default: return undefined;
  }
}
export function failureLabel(error: unknown) {
  const { message, code } = publicError(error);
  return message + '（' + code + '）';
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
