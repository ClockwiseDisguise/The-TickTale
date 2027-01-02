import type { GameActionDto, GameDto, LiveUndoStep, SimulationOperation, SnapshotDto } from '@ticktale/protocol';
import { gameRound } from '../../records/activity-labels.js';

const commands: Record<GameActionDto['type'], string> = {
  enterNight: '进入夜晚', enterDay: '进入白天', endDay: '结束白天', nominations: '开始提名',
  startVote: '开始投票', endNominations: '结束提名', lastCall: '最后提名', extend: '延长讨论',
  nominate: '提名', execute: '结算处决', forceEnd: '结束对局', groupChoiceClock: '调整倒计时',
  privateVisit: '私访说书人', publicClaim: '公开声明', reviewDeclaration: '裁定声明',
  recordPhraseTrigger: '记录触发词', useStorytellerAbility: '发动能力', judgeMadness: '裁定疯狂',
  storytellerKill: '说书人杀死玩家',
};

const seat = (value?: number | null) => value === 0 ? '说书人' : value ? value + ' 号' : '';
const join = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(' · ');

function countVote(game: GameDto, after: GameDto) {
  const vote = game.voting ?? game.pendingNomination;
  const result = after.nominations.length > game.nominations.length ? after.nominations.at(-1) : undefined;
  const spent = game.players.filter(p => p.deadVoteAvailable && after.players.some(a => a.seat === p.seat && !a.deadVoteAvailable));
  return join(vote && seat(vote.nominator) + ' 提名 ' + seat(vote.nominee),
    result?.votes !== undefined ? result.votes + ' 票' : undefined,
    spent.length ? spent.map(p => seat(p.seat)).join('、') + ' 使用死票' : undefined);
}

export function isGameStep(op: SimulationOperation) {
  return op.type === 'finishVote' || op.type === 'group' || op.type === 'progress' ||
    ('request' in op && ['room.tableAction', 'game.command', 'decision.answer', 'vote.set', 'vote.advance', 'grimoire.finish'].includes(op.request.type));
}

/** 回放到计时边界时必须仍能重做原决定，不能让计时结算越过目标。魔典授权会重新签发。 */
export function canResume(op: SimulationOperation, game: GameDto) {
  if (op.type === 'finishVote') return game.voting?.id === op.voteId && game.voting.cursor === op.expectedCursor;
  if (op.type === 'group') return op.answers.every(answer => game.decisions.some(d => d.id === answer.decisionId));
  if (!('request' in op)) return true;
  const request = op.request;
  if (request.type === 'decision.answer') return game.decisions.some(d => d.id === request.payload.decisionId);
  if (request.type === 'grimoire.finish') return !!game.grimoire?.id;
  if (request.type === 'vote.advance' || request.type === 'vote.set') return game.voting?.id === request.payload.voteId;
  if (request.type === 'game.command') {
    const command = request.payload.command;
    if (command.type === 'reviewDeclaration') return game.pendingDeclarationReview?.id === command.id;
  }
  return true;
}

// 操作摘要从落盘步骤和当时的主持视角生成，避免另存一份裁决内容或依赖日志文案。
export function describeStep(step: number, op: SimulationOperation, before: SnapshotDto, after: GameDto | null): LiveUndoStep | undefined {
  const game = before.game;
  if (!game || !after || !isGameStep(op) || (game.lifecycle !== 'ready' && game.lifecycle !== 'running')) return;
  const req = 'request' in op ? op.request : undefined;
  const actor = op.type === 'act' ? seat(op.seat) : '';
  const entry: LiveUndoStep = { step, phase: gameRound(game), label: '推进流程' };
  if (game.phase === 'day' && game.operation !== 'enterNight' && game.lifecycle === 'running') entry.caution = 'public';
  const role = (id?: string) => before.roles.find(item => item.id === id)?.name;
  if (op.type === 'group' || req?.type === 'decision.answer') {
    const grouped = op.type === 'group';
    const payload = grouped ? op.answers[0] : req?.type === 'decision.answer' ? req.payload : undefined;
    const d = game.decisions.find(item => item.id === payload?.decisionId);
    if (!d) return;
    if (d.presentation) {
      entry.actionId = d.presentation.actionId;
      entry.stepIndex = d.presentation.stepIndex;
    }
    const answer = payload?.answer;
    const values = Array.isArray(answer) ? answer : [answer];
    const subject = [seat(d.actorSeat ?? d.ownerSeat), role(d.roleId)].filter(Boolean).join(' ');
    const redHerring = d.roleId === 'fortuneteller' && d.kind === 'storyteller' && d.type === 'choosePlayer' && d.max === 1;
    const label = grouped ? '同时选择' : redHerring ? '设置干扰项' : ({
      bluffs: '恶魔伪装', recognition: '邪恶互认', grimoire: '确认魔典', choosePlayer: '选择玩家',
      chooseRole: '选择角色', registerPlayer: '判定身份', confirmation: '确认行动', chooseOption: '选择选项',
    } as Record<string, string>)[d.type] ?? '发送信息';
    entry.label = join(grouped || d.type === 'bluffs' ? undefined : subject, label);
    const choices = grouped ? op.answers.length + ' 项选择' : values.map(value =>
      typeof value === 'number' && d.type === 'choosePlayer' ? seat(value)
        : typeof value === 'string' ? role(value) ?? d.options?.find(item => item.id === value)?.label : undefined
    ).filter(Boolean).join('、').slice(0, 100);
    if (choices) entry.detail = choices;
    const result = entry.actionId && after.actionCards?.findLast(card => card.actionId === entry.actionId
      && card.stage === 'delivered' && !game.actionCards?.some(old => old.cardId === card.cardId && old.stage === 'delivered'));
    if (result && !choices && result.content.type === 'information') {
      const message = result.content.message;
      if (message.type === 'playerRole') entry.detail = join(seat(message.player.seat), role(message.role));
      if (message.type === 'twoPlayersOneRole') entry.detail = join(message.players.map(p => seat(p.seat)).join('、'), role(message.role));
      if (message.type === 'demonAmongTwo') entry.detail = message.yes ? '是' : '否';
      if ('count' in message) entry.detail = String(message.count);
    }
  } else if (op.type === 'finishVote' || req?.type === 'vote.advance' || (op.type === 'progress' && game.voting)) {
    entry.label = op.type === 'finishVote' ? '提交计票' : '确认投票';
    entry.detail = countVote(game, after);
    entry.caution = 'vote';
  } else if (req?.type === 'vote.set') {
    entry.label = join(actor, req.payload.raised || req.payload.votes ? '举手' : '放手');
  } else if (req?.type === 'grimoire.finish') {
    entry.label = join(seat(game.grimoire?.actorSeat), '结束魔典展示');
  } else if (req?.type === 'room.tableAction') {
    const action = req.payload.action;
    const traveler = 'id' in action && before.room.extras?.travelers.find(t => t.id === action.id);
    entry.label = ({
      admit: action.kind === 'admit' && action.afterAction ? '预约旅行者入座' : '旅行者入场',
      depart: '旅行者离场', move: '移动旅行者', edit: '更换旅行者角色',
      request: '申请成为旅行者', withdraw: '撤回旅行者申请', fabled: '调整传奇',
      exile: '发起流放', support: '记录流放支持', settleExile: '结算流放',
    })[action.kind];
    if (traveler) entry.detail = seat(traveler.seat);
  } else if (req?.type === 'game.command') {
    const command = req.payload.command;
    entry.label = join(actor, commands[command.type]);
    switch (command.type) {
      case 'enterDay': entry.caution = 'public'; break;
      case 'enterNight': if (game.lifecycle === 'ready') entry.label = '进入首夜'; break;
      case 'nominate': entry.label = (actor || seat(0)) + ' 提名 ' + seat(command.nominee); break;
      case 'startVote': entry.detail = countVote(game, after); break;
      case 'execute': entry.detail = seat(game.pendingExecution) || '无人处决'; break;
      case 'reviewDeclaration': entry.detail = join(seat(command.actor), command.allow ? '通过' : '驳回'); break;
      case 'publicClaim': if ('target' in command.claim) entry.detail = '指向 ' + seat(command.claim.target); break;
      case 'recordPhraseTrigger': case 'useStorytellerAbility': entry.detail = seat(command.seat); break;
      case 'judgeMadness': case 'storytellerKill': entry.detail = seat(command.target); break;
    }
  } else if (op.type === 'progress') {
    entry.label = game.lifecycle === 'ready' ? '进入首夜' : game.phase === 'night' ? commands.enterDay :
      ({ chat: commands.nominations, debate: commands.startVote, nominations: commands.endNominations,
        execution: commands.execute, complete: commands.enterNight } as Record<string, string>)[game.dayStage ?? ''] ?? entry.label;
    if (game.phase !== after.phase) entry.caution = 'public';
  }
  const deaths = game.players.filter(p => p.alive && after.players.some(a => a.seat === p.seat && !a.alive));
  if (deaths.length) {
    entry.caution = 'death';
    entry.detail = join(entry.label === commands.execute ? '' : entry.detail, deaths.map(p => seat(p.seat)).join('、') + ' 死亡');
  }
  return entry;
}
