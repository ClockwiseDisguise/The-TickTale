import type { GameInformation, JournalEntry, JournalEvent } from '@ticktale/core';
import { journalRoleName, renderJournalEntry } from './journalRendering';
import { playerName } from '../text/playerName';

export interface JournalReader {
  selfSeat?: number;
  storyteller?: boolean;
  seatNames?: ReadonlyMap<number, string>;
}

export const seatName = (seat: number, reader: JournalReader = {}) => playerName(seat, reader.seatNames?.get(seat));
export const factionName = (alignment: 'good' | 'evil') => alignment === 'good' ? '善良' : '邪恶';
export const sentence = (text: string) => `${text.replace(/[。]+$/u, '')}。`;
export const joinNames = (seats: readonly number[], reader: JournalReader = {}) => seats.map(seat => seatName(seat, reader)).join('和');
export const abilityNames: Record<string, string> = {
  information: '获取信息', divination: '占卜', executionInformation: '查验处决角色', protection: '保护',
  deathInformation: '死亡后查验', setup: '开局设置', identityEffect: '身份效果', master: '选择主人',
  voteSettlement: '计票', winCondition: '胜负判定', poison: '投毒', recognition: '邪恶互认', kill: '袭击',
  succession: '传位', settlePoison: '结算旧毒', redirect: '转移死亡', shot: '射击', nomination: '首次提名',
  grimoire: '查看魔典', takeover: '接任恶魔', decision: '裁定', passive: '被动能力',
};

export function subject(seat: number | undefined, role: string | undefined, reader: JournalReader): string {
  if (seat !== undefined && seat === reader.selfSeat) return '你';
  if (seat !== undefined && reader.seatNames?.get(seat)) return `${seatName(seat, reader)}${role ? `（${journalRoleName(role)}）` : ''}`;
  return `${seat === undefined ? '' : seatName(seat, reader)}${role ? journalRoleName(role) : seat === undefined ? '玩家' : ''}`;
}

/** This describes the delivered message, without substituting current roles or mechanical truth. */
export function informationText(message: GameInformation, recipient?: number, reader: JournalReader = {}): string {
  const name = (seat: number) => seatName(seat, reader);
  const names = (seats: readonly number[]) => joinNames(seats, reader);
  switch (message.type) {
    case 'dreamerRoles': return `${name(message.player.seat)}是${journalRoleName(message.goodRole)}或${journalRoleName(message.evilRole)}`;
    case 'abilityMalfunctionCount': return `自上个黎明到现在有${message.count}名玩家的能力因其他角色而未正常生效`;
    case 'demonVoted': return `今天白天${message.yes ? '有' : '没有'}恶魔投过票`;
    case 'minionNominated': return `今天白天${message.yes ? '有' : '没有'}爪牙发起过提名`;
    case 'sameAlignment': return `${names(message.players.map(player => player.seat))}${message.yes ? '属于同一阵营' : '属于不同阵营'}`;
    case 'artistAnswer': return `问题「${message.question}」的答案是「${{ yes: '是', no: '否', unknown: '我不知道' }[message.answer]}」`;
    case 'savantStatements': return `第一条「${message.statements[0]}」，第二条「${message.statements[1]}」`;
    case 'jugglerCount': return `公开猜测中有${message.count}次正确`;
    case 'demonKillerAmongTwo': return `${names(message.players.map(player => player.seat))}中有一人是杀死你的恶魔`;
    case 'madness': return `洗脑师要求你疯狂地证明自己是${journalRoleName(message.role)}，直到第${message.untilDawn}天黎明，否则可能被处决`;
    case 'identity': return `你的角色是${journalRoleName(message.role)}，属于${factionName(message.alignment)}阵营`;
    case 'wokeCount': return `所选玩家中有${message.count}人当晚因自身能力醒来`;
    case 'outsiderRoles': return message.roles.length ? `在场外来者是${message.roles.map(journalRoleName).join('、')}` : '没有外来者在场';
    case 'lunaticChoice': return `${name(message.player.seat)}是疯子${message.targets.length ? `，本次选择${names(message.targets.map(player => player.seat))}` : ''}`;
    case 'evilNeighborPairs': return message.count ? `场上有${message.count}对相邻的邪恶玩家` : '场上没有相邻的邪恶玩家';
    case 'evilNeighborCount': return message.count ? `左右两侧的存活邻居中有${message.count}名邪恶玩家` : '左右两侧的存活邻居中没有邪恶玩家';
    case 'demonMinionDistance': return `恶魔与最近爪牙的距离是${message.count}`;
    case 'deadEvilCount': return message.count ? `死者中有${message.count}名邪恶玩家` : '死者中没有邪恶玩家';
    case 'twoPlayersOneRole': return `${names(message.players.map(player => player.seat))}之中有一人是${journalRoleName(message.role)}`;
    case 'demonAmongTwo': return `${names(message.players.map(player => player.seat))}之中${message.yes ? '有' : '没有'}恶魔`;
    case 'playerRole': return `${name(message.player.seat)}的角色是${journalRoleName(message.role)}`;
    case 'executedRole': return `今天死于处决的${name(message.player.seat)}是${journalRoleName(message.role)}`;
    case 'noTownsfolk': return '没有可告知的镇民';
    case 'noOutsiders': return '场上没有外来者';
    case 'noMinions': return '没有可告知的爪牙';
    case 'noExecutionToday': return '今天无人死于处决';
    case 'evilRecognition': {
      const others = message.minions.filter(player => player.seat !== recipient).map(player => player.seat);
      if (recipient === message.demon.seat) return others.length ? `你的爪牙是${names(others)}` : '本局没有爪牙';
      return `${name(message.demon.seat)}是恶魔，${others.length ? `${names(others)}是你的爪牙同伴` : '你是唯一的爪牙'}`;
    }
    case 'demonBluffs': return message.bluffs.length ? `伪装角色是${message.bluffs.map(journalRoleName).join('、')}` : '未提供伪装角色';
  }
}

export function choiceText(event: Extract<JournalEvent, { type: 'choice.made' | 'choice.passed' }>, reader: JournalReader): string {
  const name = (seat: number) => seatName(seat, reader);
  const who = subject(event.chooserSeat, event.displayRole, reader);
  if (event.type === 'choice.passed') return `${who}放弃了本次选择`;
  if ('role' in event.selection) return `${who}选择了${journalRoleName(event.selection.role)}`;
  const seats = event.selection.seats;
  if (!seats.length) return `${who}没有选择玩家`;
  const targets = seats.map(seat => seat === event.chooserSeat ? '自己' : name(seat)).join('和');
  switch (journalRoleName(event.displayRole)) {
    case '僧侣': return `${who}选择保护${targets}`;
    case '投毒者': case '普卡': return `${who}选择向${targets}投毒`;
    case '小恶魔': return `${who}选择袭击${targets}`;
    case '管家': return `${who}选择了${targets}作为主人`;
    default: return `${who}选择了${targets}`;
  }
}

function changedStatus(event: Extract<JournalEvent, { type: 'status.changed' }>, reader: JournalReader): string {
  const name = (seat: number) => seatName(seat, reader);
  const changes = [
    event.before.drunk !== event.after.drunk ? event.after.drunk ? '醉酒了' : '已醒酒' : '',
    event.before.poisoned !== event.after.poisoned ? event.after.poisoned ? '中毒了' : '已解毒' : '',
    event.before.alive !== event.after.alive && event.after.alive !== undefined ? event.after.alive ? '复活了' : '死亡了' : '',
  ].filter(Boolean);
  return `${name(event.seat)}${changes.join('，') || '状态未变'}`;
}

function answerText(answer: Extract<JournalEvent, { type: 'ruling.made' }>['answer'], reader: JournalReader): string {
  const name = (seat: number) => seatName(seat, reader);
  if (answer === undefined) return '已完成';
  if (typeof answer === 'boolean') return answer ? '是' : '否';
  if (typeof answer === 'string') return journalRoleName(answer);
  if (typeof answer === 'number') return String(answer);
  if (Array.isArray(answer)) return answer.map(value => typeof value === 'number' ? name(value) : journalRoleName(value)).join('、') || '未选择';
  if ('type' in answer) return informationText(answer, undefined, reader);
  const teams = { townsfolk: '镇民', outsider: '外来者', minion: '爪牙', demon: '恶魔', traveler: '旅行者', fabled: '传奇角色' };
  return [answer.role && journalRoleName(answer.role), answer.team && teams[answer.team], answer.alignment && factionName(answer.alignment)].filter(Boolean).join('、') || '未指定身份';
}

export function compactEntry(entry: JournalEntry, reader: JournalReader): string {
  const name = (seat: number) => seatName(seat, reader);
  const names = (seats: readonly number[]) => joinNames(seats, reader);
  const information = (message: GameInformation, recipient?: number) => informationText(message, recipient, reader);
  const event = entry.event;
  const who = subject(entry.actorSeat, 'role' in event ? event.role : undefined, reader);
  const target = 'targetSeat' in event && event.targetSeat !== undefined ? name(event.targetSeat) : '';
  switch (event.type) {
    case 'game.started': return '对局开始。';
    case 'game.ended': {
      const reason = { 'all-demons-dead': '所有恶魔均已死亡', 'two-players-left': '存活玩家已不足3人', 'saint-executed': '圣徒死于处决', 'mayor-three-alive': '仅剩3名玩家且今天无人被处决' }[event.reason] ?? event.reason;
      return `${sentence(reason)}${factionName(event.winner)}阵营获胜。`;
    }
    case 'phase.changed': return event.stage === 'dusk' || event.phase === 'night' ? '入夜了。' : '天亮了。';
    case 'public.claim': {
      const claim = event.claim;
      const actor = subject(event.seat, undefined, reader);
      switch (claim.type) {
        case 'slayer': return `${actor}声明以猎手身份向${name(claim.target)}开枪。`;
        case 'moonchild': return `${actor}公开选择${name(claim.target)}。`;
        case 'statement': return `${actor}声明「${claim.text}」。`;
        case 'roleGuess': return `${actor}猜测，${claim.guesses.map(guess => `${name(guess.target.seat)}是${journalRoleName(guess.role)}`).join('，')}。`;
        case 'custom': return `${actor}声明「${claim.tag}」${claim.text === undefined ? '' : `并称「${claim.text}」`}。`;
      }
    }
    case 'declaration.resolved': return `${name(event.actor)}对${name(event.target)}的猎手声明已结算，${event.died ? `${name(event.target)}死亡` : '什么也没发生'}。`;
    case 'nomination.made': return `${subject(event.nominator, undefined, reader)}提名了${name(event.nominee)}。`;
    case 'vote.cast': {
      const yes = event.casts.filter(cast => cast.inFavor);
      const ghosts = event.casts.filter(cast => cast.deadVoteConsumed);
      return `处决${name(event.nominee)}的投票中，${yes.length ? `${names(yes.map(cast => cast.voter))}举手` : '无人举手'}${ghosts.length ? `，${names(ghosts.map(cast => cast.voter))}用掉了亡者票` : ''}。`;
    }
    case 'vote.settled': {
      const result = event.invalidated ? '本次提名作废' : event.tied ? '与此前最高票持平' : event.result === 'passed' ? `${name(event.nominee)}暂列处决候选` : event.votes < event.threshold ? `未达到${event.threshold}票门槛` : '未超过此前最高票';
      return `${subject(event.nominator, undefined, reader)}提名${name(event.nominee)}，得${event.votes}票。${result}。`;
    }
    case 'execution.resolved': return `${subject(event.seat, undefined, reader)}被处决${event.died ? '并死亡' : '，未因此死亡'}。`;
    case 'choice.made': case 'choice.passed': return sentence(choiceText(event, reader));
    case 'information.received': {
      const person = subject(event.recipientSeat, event.displayRole, reader);
      const message = event.actualMessage;
      if (message.type === 'identity') {
        if (event.channel === 'ability') return `${person}收到的信息是「${information(message)}」。`;
        return event.recipientSeat === reader.selfSeat ? sentence(information(message)) : `${person}收到的身份是${journalRoleName(message.role)}，属于${factionName(message.alignment)}阵营。`;
      }
      if (message.type === 'playerRole' && journalRoleName(event.displayRole ?? '') === '祖母') return `${person}得知，孙子是${name(message.player.seat)}，角色是${journalRoleName(message.role)}。`;
      return `${person}得知，${information(message, event.recipientSeat)}。`;
    }
    case 'grimoire.display': {
      const person = subject(event.recipientSeat, undefined, reader);
      return { authorized: `${person}获准查看魔典。`, opened: `${person}查看了魔典。`, collapsed: `${person}收起了魔典。`, ended: `对${person}的魔典展示已结束。` }[event.state];
    }
    case 'action.started': return `${who}开始${event.mode === 'simulated' ? '模拟' : ''}${abilityNames[event.abilityKey] ?? event.abilityKey}。`;
    case 'action.resolved': {
      const action = abilityNames[event.abilityKey] ?? event.abilityKey;
      const outcome = { effective: '已生效', ineffective: '未生效', noChange: '未造成变化', passed: '已放弃', scheduled: '将在后续夜晚结算' }[event.outcome];
      const reason = event.reason ? `（${({ impaired: '醉酒或中毒', simulated: '模拟能力', notDemon: '目标未被视为恶魔', notTownsfolk: '提名者未被视为镇民' }[event.reason] ?? event.reason)}）` : '';
      return `${who}${target ? `对${target}的` : '的'}${action}${outcome}${reason}。`;
    }
    case 'death.resolved': {
      const person = name(event.seat);
      const protections = event.preventedBy?.map(p => subject(p.seat, p.role, reader)).join('、');
      const bypassed = event.bypassedPreventions?.map(p => subject(p.seat, p.role, reader)).join('、');
      if (event.outcome === 'prevented') return `${person}的死亡被${protections || '保护'}阻止。`;
      if (event.outcome === 'noChange') return `针对${person}的行动未造成新的死亡。`;
      return `${person}${event.sourceSeat === null ? '' : `因${name(event.sourceSeat)}的行动`}死亡${bypassed ? `，穿透了${bypassed}的保护` : ''}。`;
    }
    case 'life.changed': case 'life.announced': return `${subject(event.seat, undefined, reader)}${event.alive ? '复活' : '死亡'}。`;
    case 'status.changed': return sentence(changedStatus(event, reader));
    case 'effect.changed': return `${subject(event.sourceSeat, event.role, reader)}对${name(event.targetSeat)}的${event.kind === 'drunk' ? '醉酒效果' : '毒'}${{ active: '生效了', suspended: '暂时失效', ended: '已结束' }[event.state]}。`;
    case 'privateState.changed': return event.key === 'protection'
      ? `${subject(event.ownerSeat, 'monk', reader)}对${target}的保护${event.state === 'active' ? '已生效' : '已结束'}。`
      : `${target}${event.state === 'active' ? '成为' : '不再是'}${subject(event.ownerSeat, 'butler', reader)}的主人。`;
    case 'identity.changed': return `${name(event.seat)}由${journalRoleName(event.before)}变为${journalRoleName(event.after)}。`;
    case 'alignment.changed': return `${name(event.seat)}由${factionName(event.before)}转为${factionName(event.after)}。`;
    case 'registration.resolved': {
      const after = event.after;
      const value = event.reading === 'alignment' && 'alignment' in after ? factionName(after.alignment) : 'role' in after ? journalRoleName(after.role) : [after.drunk ? '醉酒' : '清醒', after.poisoned ? '中毒' : '未中毒'].join('、');
      return `${event.askerSeat === null ? '这次查验' : `${name(event.askerSeat)}的查验`}中，${name(event.seat)}被视为${value}。`;
    }
    case 'ruling.made': {
      if (event.answer === undefined) return `对${who}的本次裁定已完成。`;
      const answer = event.rule === 'chooseAlignment' && (event.answer === 'good' || event.answer === 'evil') ? factionName(event.answer) : answerText(event.answer, reader);
      if (event.answer === true) return `说书人确认了${who}的${abilityNames[event.abilityKey] ?? '行动'}。`;
      return `说书人为${who}的本次行动选定了「${answer}」。`;
    }
    case 'setup.applied':
      if (event.rule === 'redHerring') return `${target}是${who}的干扰项。`;
      if (event.rule === 'disguise' && event.selectedRole) return `${who}收到的身份是${journalRoleName(event.selectedRole)}。`;
      if (event.countDelta !== undefined) return `因${who}在场，外来者数量${event.countDelta >= 0 ? '增加' : '减少'}${Math.abs(event.countDelta)}名。`;
      return `${who}完成了开局设置${target ? `，目标是${target}` : ''}。`;
    case 'rule.applied':
      if (event.rule === 'ballotAdjusted') return event.votesBefore === undefined || event.votesAfter === undefined
        ? `因${who}的能力，本轮${target ? `${target}的` : ''}票重已调整。`
        : `因${who}的能力，本轮${target}的票由${event.votesBefore}票改为${event.votesAfter}票。`;
      if (event.rule === 'abilityConsumed') return `${who}已用掉本局能力。`;
      if (event.rule === 'immediateExecution') return `${target}因${who}的能力被立即处决。`;
      if (event.rule === 'redirect') return `${who}的死亡转移给${target}。`;
      if (event.rule === 'nominationInvalidated') return `因${who}的能力，本轮对${target}的提名作废。`;
      if (event.winner) return `${who}的胜负条件触发，${factionName(event.winner)}阵营获胜。`;
      return renderJournalEntry(entry, name);
  }
}
