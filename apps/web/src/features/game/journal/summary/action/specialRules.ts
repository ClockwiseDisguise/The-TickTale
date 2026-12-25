import { rolesAt } from '../../journalOpening';
import { journalRoleName } from '../../journalRendering';
import { factionName, groupAnswer, joinSubjects, seatName } from '../../summaryText';
import { deathOutcomeClause, eventOf, eventsOf } from '../shared';
import type { ActionRule } from './context';

// 这些行动先确定计划，触发时另记实际结果。不能把计划一直显示成待办。
const plannedActionRule: ActionRule = ({ reader, result, entries, actorWho, actorSeat, cause }) => {
  if (!reader.storyteller || !result) return;
  const { role, abilityKey, outcome, targetSeat } = result;
  const target = targetSeat && seatName(targetSeat, reader);
  if (role === 'jinyiwei' && abilityKey === 'sacrifice' && outcome === 'effective' && target)
    return `${actorWho}代替${target}死亡。`;
  if (outcome === 'scheduled') {
    if (role === 'jinyiwei' && abilityKey === 'protect' && target)
      return `${actorWho}选择保护${target}，在下个黄昏前为其代死。`;
    if (role === 'nichen' && abilityKey === 'pair' && target)
      return `${actorWho}与${target}结对，任一方被处决时另一方可能转为邪恶。`;
    if (role === 'xaan' && abilityKey === 'poison-townsfolk')
      return `${actorWho}的群体中毒被拦截，延至黎明重新判定。`;
  }
  const replies = eventsOf(entries, 'group-choice.resolved').filter(reply => reply.seat === actorSeat && reply.value !== undefined);
  const first = replies[0];
  if (role === 'fangshi' && abilityKey === 'chooseNight' && first)
    return `${actorWho}选择在${first.optionLabel ?? `第${first.value}夜`}获知在场角色。`;
  if (role === 'dagengren' && abilityKey === 'guess' && first)
    return `${actorWho}猜测本夜首名死者与自己的距离为${first.value}${outcome === 'ineffective' ? `，${cause}，猜测无效` : ''}。`;
  const selected = eventOf(entries, 'choice.made')?.selection;
  if (!selected || !('role' in selected)) return;
  const chosen = journalRoleName(selected.role);
  if (role === 'xionghaizi' && abilityKey === 'mischief' && outcome === 'scheduled')
    return `${actorWho}选择了${chosen}，令其在下个黄昏前获得错误信息。`;
  if (role === 'niangjiushi' && abilityKey === 'brew' && replies.length) {
    const values = replies.map(reply => reply.optionLabel ?? groupAnswer(reply.value, reader) ?? journalRoleName(String(reply.value)));
    return `${actorWho}为${chosen}下次获得的信息拟定了「${values.join('、')}」${outcome === 'scheduled' ? '' : '，本次未生效'}。`;
  }
};

// A mandatory pass records a timing constraint, not a choice to decline.
const mandatoryPassRule: ActionRule = ctx => {
  const { start, result, entries } = ctx;
  if (start?.abilityKey === 'pass' && result?.outcome === 'passed'
    && eventOf(entries, 'attack.declared')?.kind === 'pass' && !eventOf(entries, 'choice.passed')) return '';
  return undefined;
};

// Special self-contained mechanical actions (Storyteller / Revealed view):
const surviveFirstDeathRule: ActionRule = ctx => {
  const { start, result, reader, actorWho } = ctx;
  if (start?.abilityKey === 'surviveFirstDeath' && result?.outcome === 'effective' && reader.selfSeat === undefined) {
    return `${actorWho}触发首次免死，暗中保持存活并在场面上表现为死亡。`;
  }
  return undefined;
};

const statementRule: ActionRule = ctx => {
  const { start, reader, entries, actorWho, administrative, result } = ctx;
  if (start?.abilityKey === 'statement' && reader.selfSeat === undefined) {
    const ruling = eventOf(entries, 'ruling.made');
    if (ruling && typeof ruling.answer === 'boolean') {
      const claim = eventOf(entries, 'public.claim');
      if (claim?.claim.type === 'statement') return `${actorWho}声明「${claim.claim.text}」，说书人裁定为${ruling.answer ? '真' : '假'}。`;
      return `说书人裁定${actorWho}今日的公开声明为「${ruling.answer ? '真' : '假'}」。`;
    }
    if (administrative && !ruling && (!result || result.outcome === 'effective')) return '';
  }
  return undefined;
};

const gossipDeathRule: ActionRule = ctx => {
  const { start, result, reader, entries, actorSeat, actorWho, malady } = ctx;
  if (start?.abilityKey === 'death' && start.role === 'gossip' && result && reader.selfSeat === undefined) {
    const deaths = eventsOf(entries, 'death.resolved');
    if (deaths.length) {
      const clauses = deaths.map(death => deathOutcomeClause(death, actorSeat, reader, true));
      return `${actorWho}因今日公开声明属实，造成${clauses.join('；')}。`.replace('造成', deaths[0]!.outcome === 'killed' ? '使' : '触发死亡结算，');
    }
    return malady
      ? `${actorWho}结算今日公开声明，因当时${malady}未造成死亡。`
      : `${actorWho}今日公开声明不成立，本夜未造成死亡。`;
  }
  return undefined;
};

const tinkerDeathRule: ActionRule = ctx => {
  const { start, result, reader, actorWho, entries, actorSeat } = ctx;
  if (start?.abilityKey === 'death' && start.role === 'tinker' && result && reader.selfSeat === undefined) {
    const death = eventOf(entries, 'death.resolved');
    if (death?.outcome === 'killed') return `说书人裁定${actorWho}因自身能力死亡。`;
    if (death?.outcome === 'prevented') return `说书人裁定${actorWho}触发死亡，${deathOutcomeClause(death, actorSeat, reader, false)}。`;
    return `说书人本夜未让${actorWho}死亡。`;
  }
  return undefined;
};

const virginNominationRule: ActionRule = ctx => {
  const { start, reader, result, entries, actorWho, cause } = ctx;
  if (start?.abilityKey === 'nomination' && start.role === 'virgin' && reader.selfSeat === undefined) {
    const nominator = result?.targetSeat !== undefined ? seatName(result.targetSeat, reader) : '提名者';
    if (entries.some(entry => entry.event.type === 'rule.applied' && entry.event.rule === 'immediateExecution')) {
      return `${nominator}首次提名${actorWho}，被视为镇民并立即被处决。`;
    }
    if (result?.outcome === 'ineffective') {
      return `${nominator}首次提名${actorWho}，${cause}，能力已消耗且未触发处决。`;
    }
    if (result?.reason === 'notTownsfolk') {
      return `${nominator}首次提名${actorWho}，因${nominator}未被视为镇民，能力已消耗且提名照常进行。`;
    }
  }
  return undefined;
};

const ogreFriendRule: ActionRule = ctx => {
  const { reader, start, entries, actorSeat, actorWho } = ctx;
  if (reader.storyteller && start?.role === 'ogre' && start.abilityKey === 'friend') {
    const selected = eventOf(entries, 'choice.made')?.selection;
    const friend = selected && 'seats' in selected ? selected.seats[0] : undefined;
    const rule = eventsOf(entries, 'interaction.applied').find(item => item.stage === 'alignmentDecision'
      && (item.ruleId === 'ogre-spy' || item.ruleId === 'ogre-recluse'));
    if (friend !== undefined && rule) {
      const reason = rule.ruleId === 'ogre-spy' ? '间谍对食人魔始终登记为邪恶' : '陌客本次登记为邪恶';
      const changed = eventsOf(entries, 'alignment.changed').some(item => item.seat === actorSeat);
      const informed = eventsOf(entries, 'information.received').some(item => item.recipientSeat === actorSeat
        && item.actualMessage.type === 'identity' && item.actualMessage.alignment === 'evil');
      return `${actorWho}选择${seatName(friend, reader)}作为朋友，${reason}，食人魔${changed ? '转为邪恶' : '阵营不变'}${informed ? '并获知自己的阵营' : ''}。`;
    }
  }
  return undefined;
};

const fearmongerFearRule: ActionRule = ctx => {
  const { reader, start, result, history, actionId, entries, actorWho } = ctx;
  if (reader.storyteller && start?.abilityKey === 'fear') {
    // A public announcement can split the resolution from the private choice.
    const resolution = result ?? eventOf(history.filter(item => item.actionId === actionId), 'action.resolved');
    const notified = eventsOf(entries, 'information.received').filter(item =>
      item.actualMessage.type === 'abilityChoice' && item.actualMessage.role === 'fearmonger');
    if (notified.length && resolution?.targetSeat !== undefined) {
      const recipients = joinSubjects(notified.map(item => item.recipientSeat), reader);
      const outcome = resolution.outcome === 'ineffective' ? '本次选择无效' : '维齐尔不能立即处决该玩家';
      return `${actorWho}选择了${seatName(resolution.targetSeat, reader)}，${recipients}已获知目标。${outcome}。`;
    }
  }
  return undefined;
};

const preacherChosenRule: ActionRule = ctx => {
  const { reader, entries, actorSeat, actorWho } = ctx;
  const silenced = eventsOf(entries, 'information.received').find(item => item.actualMessage.type === 'preacherChosen');
  if (reader.storyteller && silenced && actorSeat !== undefined)
    return `${actorWho}选中了${seatName(silenced.recipientSeat, reader)}，使其失去能力。`;
  return undefined;
};

const madnessAlignmentRule: ActionRule = ctx => {
  const { reader, entries, actorSeat, actorWho } = ctx;
  const instruction = eventsOf(entries, 'information.received').find(item => item.actualMessage.type === 'madnessAlignment');
  if (reader.storyteller && instruction?.actualMessage.type === 'madnessAlignment' && actorSeat !== undefined) {
    const { player, alignment } = instruction.actualMessage;
    return `${actorWho}要求${seatName(instruction.recipientSeat, reader)}疯狂地证明${seatName(player.seat, reader)}属于${factionName(alignment)}阵营。`;
  }
  return undefined;
};

const madnessRulingRule: ActionRule = ctx => {
  const { start, choiceEvents, result, reader, actorWho } = ctx;
  if (start?.abilityKey === 'madness' && !choiceEvents.length && result && reader.selfSeat === undefined) {
    const targetName = result?.targetSeat !== undefined ? seatName(result.targetSeat, reader) : actorWho;
    if (start.role === 'jinweijun') return result.outcome === 'scheduled'
      ? `说书人认定${targetName}刚向他人表达求死意愿，裁定立即处决。`
      : `说书人核对了${targetName}当时的言论，未处决该玩家。`;
    return result?.outcome === 'scheduled'
      ? `说书人裁定${targetName}违背${journalRoleName(start.role)}的疯狂约束，立即执行处决。`
      : `说书人审核了${targetName}的疯狂表现，裁定不予处决。`;
  }
  return undefined;
};

// Madness night action (Cerenovus) when Storyteller views both choice and target's madness receipt:
const cerenovusMadnessReceiptRule: ActionRule = ctx => {
  const { entries, start, choiceEvents, reader, actorWho } = ctx;
  const madnessReceipt = eventsOf(entries, 'information.received').find(item => item.actualMessage.type === 'madness');
  if (start?.abilityKey === 'madness' && choiceEvents.length && madnessReceipt?.actualMessage.type === 'madness' && reader.selfSeat !== madnessReceipt.recipientSeat) {
    const targetLabel = seatName(madnessReceipt.recipientSeat, reader);
    const madRole = journalRoleName(madnessReceipt.actualMessage.role);
    return `${actorWho}要求${targetLabel}疯狂地证明自己是${madRole}（持续至第${madnessReceipt.actualMessage.untilDawn}天黎明）。`;
  }
  return undefined;
};

// Exorcist effective wake suppression with cross-seat Demon notice:
const exorciseCrossSeatNoticeRule: ActionRule = ctx => {
  const { actorSeat, entries, start, result, reader, history, actorWho } = ctx;
  const crossPlayerRoleReceipt = actorSeat !== undefined
    ? eventsOf(entries, 'information.received').find(item => item.recipientSeat !== actorSeat && item.actualMessage.type === 'playerRole')
    : undefined;
  if (start?.abilityKey === 'exorcise' && result?.outcome === 'effective' && crossPlayerRoleReceipt && reader.selfSeat !== crossPlayerRoleReceipt.recipientSeat) {
    const targetLabel = seatName(crossPlayerRoleReceipt.recipientSeat, reader);
    if (reader.storyteller && rolesAt(history, reader, entries[0]!.seq).get(crossPlayerRoleReceipt.recipientSeat) === 'yaggababble')
      return `${actorWho}对${targetLabel}驱魔。对方得知了驱魔人的身份，本夜无法杀人。`;
    return `${actorWho}对${targetLabel}驱魔。对方得知了驱魔人的身份，本夜不会因恶魔能力醒来。`;
  }
  return undefined;
};

export const specialRules: readonly ActionRule[] = [
  plannedActionRule,
  mandatoryPassRule,
  surviveFirstDeathRule,
  statementRule,
  gossipDeathRule,
  tinkerDeathRule,
  virginNominationRule,
  ogreFriendRule,
  fearmongerFearRule,
  preacherChosenRule,
  madnessAlignmentRule,
  madnessRulingRule,
  cerenovusMadnessReceiptRule,
  exorciseCrossSeatNoticeRule,
];
