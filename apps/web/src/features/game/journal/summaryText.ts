import type { GameInformation, JournalEntry, JournalEvent } from '@ticktale/core';
import { getCopy } from '../../../shared/i18n';
import { journalRoleId, journalRoleName, renderInformation, renderJournalEntry } from './journalRendering';
import { playerName } from '../text/playerName';
import { organGrinderChoice, rolePresentation } from '../actions/roleCopy';
import { amnesiacSummary, isAmnesiacInformation } from '../amnesiac/copy';
import { alchemistReceipt, anonymousClaimText, informationPlayerNames, unhandledInformation } from '@ticktale/characters/reference';
import { demonNotice } from '@ticktale/core';
import {
  announcementText, choiceContextText, effectClause, groupChoiceClause, privateStateClause, playerChoiceVerb, quotedClaim,
  tableAbilityNames, tableClaimText, tableChoiceText, tableNoticeClause, verdictReasonText,
} from '@ticktale/characters/journal-text';

export interface JournalReader {
  selfSeat?: number;
  storyteller?: boolean;
  settlement?: boolean;
  seatNames?: ReadonlyMap<number, string>;
  seatCount?: number;
  seatRoles?: ReadonlyMap<number, string>;
  eventRoles?: ReadonlyMap<number, string>;
}

/** UI seat labels and engine events use different spellings of the same role ID. */
export function seatShowsRole(reader: JournalReader, seat: number, role: string) {
  const shown = reader.storyteller && reader.eventRoles?.get(seat);
  return !!shown && journalRoleId(shown) === journalRoleId(role);
}

export function seatName(seat: number, reader: JournalReader = {}, statedRole?: string) {
  const name = playerName(seat, reader.seatNames?.get(seat));
  const role = reader.storyteller && reader.eventRoles?.get(seat);
  if (role && getCopy().english && !(statedRole && seatShowsRole(reader, seat, statedRole))) return name + ' (' + getCopy().label(journalRoleName(role)) + ')';
  return role && !(statedRole && seatShowsRole(reader, seat, statedRole)) ? `${name}（${journalRoleName(role)}）` : name;
}

type Death = Extract<JournalEvent, { type: 'death.resolved' }>;

export function protectionNames(death: Death, reader: JournalReader, bypassed = false) {
  const sources = bypassed ? death.bypassedPreventions : death.preventedBy;
  return joinList((sources ?? []).map(p => {
    if (p.seat === null) return '说书人的' + journalRoleName(p.role);
    if (p.role === 'princess' && seatShowsRole(reader, p.seat, 'cannibal'))
      return seatName(p.seat, reader) + '继承的公主能力';
    return subject(p.seat, p.role, reader);
  }));
}

export function survivalClause(death: Death, reader: JournalReader) {
  const only = death.preventedBy?.length === 1 ? death.preventedBy[0] : undefined;
  if (only && death.tags.includes('demon-ability') && ['summoner', 'pithag'].includes(only.role))
    return '受说书人按造魔规则保护，免于死亡';
  if (only?.seat === death.seat) {
    const source = reader.eventRoles?.has(death.seat) && !seatShowsRole(reader, death.seat, only.role)
      ? `${journalRoleName(only.role)}的` : '自身';
    return `凭${source}能力免于死亡`;
  }
  const protectors = protectionNames(death, reader);
  if (!protectors) return '受到保护，免于死亡';
  return `因${protectors}的${only?.role === 'monk' ? '守护' : '保护'}免于死亡`;
}

export function deathOutcomeClause(death: Death, actorSeat: number | undefined, reader: JournalReader, inlineAfterChoice: boolean) {
  const person = seatName(death.seat, reader);
  if (death.outcome === 'prevented') {
    const only = death.preventedBy?.length === 1 ? death.preventedBy[0] : undefined;
    return (only?.seat === death.seat ? subject(death.seat, only.role, reader) : person) + survivalClause(death, reader);
  }
  if (death.outcome === 'noChange') return `${person}未因此死亡`;
  if (death.hostSeat !== undefined) return `宿主${seatName(death.hostSeat, reader)}死亡，${person}随之死亡`;
  const bypassed = protectionNames(death, reader, true);
  const bypass = bypassed ? `无视${bypassed}的保护，` : '';
  if (inlineAfterChoice && death.sourceSeat === actorSeat) return `${bypass}${person}死亡`;
  if (death.sourceSeat === null && death.tags.includes('pierce') && !death.tags.includes('execution'))
    return `说书人${bypass}裁定${person}死亡`;
  if (death.sourceSeat === death.seat) return `${bypass}${person}因自身能力死亡`;
  if (death.sourceSeat === null) return `${bypass}${person}死亡`;
  return `${bypass}${person}因${seatName(death.sourceSeat, reader)}的能力死亡`;
}

export function identityClause(event: Extract<JournalEvent, { type: 'identity.changed' }>, reader: JournalReader) {
  // The change itself has a before/after pair. A role suffix from the roster would repeat one of them.
  const person = playerName(event.seat, reader.seatNames?.get(event.seat));
  return `${person}由${journalRoleName(event.before)}变为${journalRoleName(event.after)}`;
}

export const factionName = (alignment: 'good' | 'evil') => alignment === 'good' ? '善良' : '邪恶';
export const sentence = (text: string) => `${text.replace(/[。]+$/u, '')}。`;
export function joinList(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  if (items.length === 2) return `${items[0]}和${items[1]}`;
  return `${items.slice(0, -1).join('、')}和${items.at(-1)}`;
}
export const joinNames = (seats: readonly number[], reader: JournalReader = {}) => joinList(seats.map(seat => seatName(seat, reader)));
export const joinSubjects = (seats: readonly number[], reader: JournalReader = {}) => joinList(seats.map(seat => subject(seat, undefined, reader)));

export const abilityNames: Record<string, string> = {
  ...tableAbilityNames,
  information: '获取信息', divination: '占卜', executionInformation: '查验处决角色', protection: '保护',
  deathInformation: '死亡后查验', setup: '开局设置', identityEffect: '身份效果', master: '选择主人',
  voteSettlement: '计票', winCondition: '胜负判定', poison: '投毒', recognition: '邪恶互认', kill: '袭击',
  succession: '传位', settlePoison: '结算旧毒', redirect: '转移死亡', shot: '射击', nomination: '首次提名',
  grimoire: '查看魔典', takeover: '接任恶魔', decision: '裁定', passive: '被动能力',
  survival: '首次免死', surviveFirstDeath: '首次假死', assassinate: '刺杀',
  drink: '共饮醉酒', inebriate: '施加醉酒', intoxicate: '施加醉酒', drunk: '心上人醉酒', drunkenness: '群体醉酒',
  gamble: '猜测角色', exorcise: '驱魔', exorcism: '驱魔', resurrection: '复活', resurrect: '复活',
  regurgitate: '反刍复活', charge: '蓄力', gossip: '公开造谣', statement: '公开声明判定', performance: '歌伶演出',
  outsiders: '获知外来者', appearance: '假死表现', preventExecutionDeath: '处决免死',
  death: '能力致死', deathDefault: '默认选择自己', proxyChoice: '说书人代选', deathKill: '月之子致死',
  charm: '交换身份', exchange: '交换角色', transform: '改变角色', gainAbility: '获取能力', turnEvil: '转为邪恶阵营',
  chosen: '被选反应', curse: '诅咒', 'curse-death': '诅咒致死', madness: '疯狂判定',
  bluffs: '发送恶魔伪装', fear: '设置恐惧目标', 'protect-execution': '保护免于处决',
  learnAbility: '告知炼金配方', grantAbility: '告知授予的能力', revealKing: '告知国王身份',
  summon: '召唤恶魔', selfDrunk: '选择自醉', twinRecognition: '双子互认', changeCharacters: '更换角色',
};
export const abilityLabel = (key: string): string => abilityNames[key] ?? abilityNames[key.split(':')[0]!] ?? '行动';

export function subject(seat: number | undefined, role: string | undefined, reader: JournalReader): string {
  if (seat !== undefined && seat === reader.selfSeat) return '你';
  if (seat !== undefined && reader.storyteller && reader.eventRoles?.has(seat)) return seatName(seat, reader);
  if (seat !== undefined && reader.seatNames?.get(seat)) return `${seatName(seat, reader)}${role ? `（${journalRoleName(role)}）` : ''}`;
  return `${seat === undefined ? '' : seatName(seat, reader)}${role ? journalRoleName(role) : seat === undefined ? '玩家' : ''}`;
}

export function artistAnswerLabel(answer: 'yes' | 'no' | 'unknown'): string {
  return { yes: '是', no: '否', unknown: '我不知道' }[answer];
}

/** This describes the delivered message, without substituting current roles or mechanical truth. */
export function informationText(message: GameInformation, recipient?: number, reader: JournalReader = {}, displayRole?: string): string {
  const name = (seat: number) => seatName(seat, reader);
  const names = (players: readonly { seat: number }[]) => joinList(informationPlayerNames(players, name));
  const receipt = () => renderInformation(message, name).replace(/[。]+$/u, '');
  const isSelf = recipient === undefined || recipient === reader.selfSeat;
  if (isAmnesiacInformation(message)) return receipt();
  switch (message.type) {
    case 'secretWord': return `秘密词是「${message.word}」`;
    case 'langzhongWord': return `能力提示词为「${message.word}」`;
    case 'secretPhrase': return `秘密短语是「${message.phrase}」`;
    case 'permanentCaretaker': return '已接手小怪宝，将一直照看到游戏结束';
    case 'madnessAlignment': return `${isSelf ? '你' : ''}须疯狂地证明${name(message.player.seat)}属于${factionName(message.alignment)}阵营`;
    case 'highPriestessPlayer': return `说书人建议${isSelf ? '你' : ''}与${name(message.player.seat)}交谈`;
    case 'shugenjaDirection': return `距离${isSelf ? '你' : '自己'}最近的邪恶玩家在${message.direction === 'clockwise' ? '顺时针' : '逆时针'}方向`;
    case 'kingRole': return `${journalRoleName(message.role)}仍然存活`;
    case 'preacherChosen': return `传教士选中了${isSelf ? '你' : '自己'}，能力随之失效`;
    case 'yinlurenHit': return receipt();
    case 'bingbiPlayer': return `秉笔获知的玩家是${name(message.player.seat)}`;
    case 'puzzlemasterDemon': case 'bountyHunterPlayer': case 'villageIdiotAlignment': return receipt();
    case 'gudiaoRole': return `蛊毒标记移至${journalRoleName(message.role)}`;
    case 'tixingguanRole': return `${isSelf ? '你' : '自己'}首次提名的玩家是${journalRoleName(message.role)}`;
    case 'heshangTriggered': return '和尚能力已触发';
    case 'chongfeiException': return `说书人为${isSelf ? '你' : '自己'}破例，阻止了这次${{ death: '死亡', drunk: '醉酒', poisoned: '中毒' }[message.effect]}`;
    case 'yishiAnswer': return `${isSelf ? '你' : '自己'}声明时，${journalRoleName(message.role)}${message.yes ? '在场' : '不在场'}`;
    case 'qintianjianDirection': return message.direction === 'equal'
      ? `两个方向最近的邪恶玩家与${isSelf ? '你' : '自己'}等距` : receipt();
    case 'fangshiRoles': return `${message.roles.map(journalRoleName).join('、')}在场`;
    case 'zhifuDeath': return `自白天至本夜，${message.yes ? '有' : '没有'}外来者、爪牙或恶魔死亡`;
    case 'yinyangshiRoles': case 'noblePlayers':
    case 'stewardPlayer': case 'dianxiaoerGuests': case 'knightPlayers':
    case 'generalAdvantage': case 'nightwatchmanKnown': case 'fishermanAdvice': case 'kingKnown': case 'choirboyDemon':
    case 'alignmentPlayers': return receipt();
    case 'dreamerRoles': return `${name(message.player.seat)}是${journalRoleName(message.goodRole)}或${journalRoleName(message.evilRole)}`;
    case 'abilityMalfunctionCount': return message.count ? `自上个黎明起，${message.count}名玩家的能力受其他角色干扰` : '自上个黎明起，无人的能力受其他角色干扰';
    case 'demonVoted': return `当天${message.yes ? '有' : '没有'}恶魔投过票`;
    case 'minionNominated': return `当天${message.yes ? '有' : '没有'}爪牙发起过提名`;
    case 'sameAlignment': return `${names(message.players)}${message.yes ? '属于同一阵营' : '属于不同阵营'}`;
    case 'artistAnswer': return `问题「${message.question}」的答案是「${artistAnswerLabel(message.answer)}」`;
    case 'savantStatements': return `两条信息分别是「${message.statements[0]}」和「${message.statements[1]}」`;
    case 'jugglerCount': return `猜中了${message.count}次`;
    case 'demonKillerAmongTwo': return `${names(message.players)}中有一人是${message.trigger === 'selection' ? '选中' : '杀死'}${isSelf ? '你' : '自己'}的恶魔`;
    case 'madness': return isSelf
      ? `洗脑师要求你疯狂地证明自己是${journalRoleName(message.role)}，直到第${message.untilDawn}天黎明，否则可能被处决`
      : `需疯狂地证明自己是${journalRoleName(message.role)}，直到第${message.untilDawn}天黎明，否则可能被处决`;
    case 'identity': return `${isSelf ? '你的角色' : '角色'}是${journalRoleName(message.role)}，属于${factionName(message.alignment)}阵营`;
    case 'nightWake': return `${name(message.seat)}醒来`;
    case 'abilityState': return `能力已${message.permanent ? '永久失效' : message.active ? '恢复' : '失效'}`;
    case 'abilityChoice': return `${journalRoleName(message.role)}选择了${names(message.players)}`;
    case 'alignment': return `${isSelf ? '你的' : ''}阵营变为${factionName(message.alignment)}`;
    case 'wokeCount': return message.count ? `所选玩家中有${message.count}人当晚因自身能力醒来` : '所选玩家当晚均未因自身能力醒来';
    case 'outsiderRoles': return message.roles.length ? `在场外来者是${message.roles.map(journalRoleName).join('、')}` : '场上没有外来者';
    case 'lunaticChoice': return `${name(message.player.seat)}是疯子${message.roles?.length ? `，选择了${message.roles.map(journalRoleName).join('、')}` : message.targets.length ? `，选择了${names(message.targets)}` : ''}`;
    case 'evilNeighborPairs': return message.count ? `场上有${message.count}对相邻的邪恶玩家` : '场上没有相邻的邪恶玩家';
    case 'evilNeighborCount': return message.count ? `相邻的存活玩家中有${message.count}名邪恶玩家` : '相邻的存活玩家中没有邪恶玩家';
    case 'demonMinionDistance': return `恶魔与最近爪牙的距离为${message.count}`;
    case 'deadEvilCount': return message.count ? `死者中有${message.count}名邪恶玩家` : '死者中没有邪恶玩家';
    case 'twoPlayersOneRole': return `${names(message.players)}中有一人是${journalRoleName(message.role)}`;
    case 'demonAmongTwo': return `${names(message.players)}中${message.yes ? '有' : '没有'}恶魔`;
    case 'balloonistPlayer': return `${isSelf ? '你' : name(recipient)}得知的玩家是${name(message.player.seat)}`;
    case 'playerRole': return `${seatName(message.player.seat, reader, message.role)}是${journalRoleName(message.role)}`;
    case 'executedRole': return seatShowsRole(reader, message.player.seat, message.role)
      ? `死于处决的是${name(message.player.seat)}` : `死于处决的${name(message.player.seat)}是${journalRoleName(message.role)}`;
    case 'noTownsfolk': return '没有可告知的镇民';
    case 'noOutsiders': return '场上没有外来者';
    case 'noMinions': return '没有可告知的爪牙';
    case 'noExecutionToday': return '今天无人死于处决';
    case 'abilityGrant': return `${isSelf ? '你' : ''}${message.direction === 'given' ? '授予' : '获得'}了${journalRoleName(message.role)}的能力`;
    case 'roleInPlay': return displayRole?.toLowerCase() === 'alchemist'
      ? alchemistReceipt(message.role, isSelf ? '你' : '自己')
      : message.selected ? `${journalRoleName(message.role)}选中了${isSelf ? '你' : '自己'}` : receipt();
    case 'teamRecognition': {
      if (demonNotice(message)) return receipt();
      if (message.audience === 'demon' && (message.groupRole === 'legion' || displayRole?.toLowerCase() === 'legion')) return `同组军团玩家是${names(message.demons)}`;
      if (message.audience === 'demon') return `爪牙候选：${names(message.minions) || '无'}`;
      return receipt();
    }
    case 'evilRecognition': {
      const others = message.minions.filter(player => player.seat !== recipient);
      if (recipient === message.demon.seat) {
        return others.length ? `${isSelf ? '你的' : ''}爪牙是${names(others)}` : '本局没有爪牙';
      }
      if (isSelf) {
        return `${name(message.demon.seat)}是恶魔，${others.length ? `${names(others)}是你的爪牙同伴` : '你是唯一的爪牙'}`;
      }
      return `${name(message.demon.seat)}是恶魔，${others.length ? `同伴爪牙是${names(others)}` : '场上没有其他爪牙'}`;
    }
    case 'demonBluffs': return message.bluffs.length ? `伪装角色是${message.bluffs.map(journalRoleName).join('、')}` : '未提供伪装角色';
    case 'tableNotice': return tableNoticeClause(message.text, displayRole, name, isSelf);
    default: return unhandledInformation(message);
  }
}

export function choiceText(event: Extract<JournalEvent, { type: 'choice.made' | 'choice.passed' }>, reader: JournalReader, actorOverride?: string): string {
  const name = (seat: number) => seatName(seat, reader);
  const actor = actorOverride ?? subject(event.chooserSeat, event.displayRole, reader);
  const roleName = journalRoleName(event.displayRole);
  const who = !event.choiceContext ? actor : roleName === '利维坦' || roleName === '暴乱'
    ? `${actor}按与${event.choiceContext}的相克规则`
    : `${choiceContextText(event.choiceContext, name)} · ${actor}`;
  if (event.choiceOperation === 'exchange') {
    if (event.type === 'choice.passed') return `${who}选择不交换角色`;
    if ('seats' in event.selection) return `${who}选择交换${joinList(event.selection.seats.map(name))}的角色`;
  }
  if (roleName === '街头风琴手' && event.choiceKind === 'player') {
    const drunk = event.type === 'choice.made' && 'seats' in event.selection && event.selection.seats.includes(event.chooserSeat);
    return `${who}选择${drunk ? organGrinderChoice.on : organGrinderChoice.off}`;
  }
  if (event.type === 'choice.passed') {
    const passed = tableChoiceText(event, who, '');
    if (passed) return passed;
    if (roleName === '珀') return `${who}选择蓄力`;
    if (rolePresentation[journalRoleId(event.displayRole).toLowerCase()]?.preservesAbility) return `${who}暂不使用能力`;
    return `${who}放弃选择`;
  }
  if ('role' in event.selection) {
    const selectedRole = joinList([event.selection.role, ...event.selection.additionalRoles ?? []].map(id => journalRoleName(id)));
    if (roleName === '哲学家') return `${who}选择获得${selectedRole}的能力`;
    if (roleName === '侍臣') return `${who}选择使${selectedRole}醉酒`;
    return `${who}选择了${selectedRole}`;
  }
  const seats = event.selection.seats;
  if (!seats.length) return `${who}未选择玩家`;
  const targets = joinList(seats.map(seat => seat === event.chooserSeat ? '自己' : name(seat)));
  return tableChoiceText(event, who, targets) ?? playerChoiceVerb(event.choiceContext || event.grantedByOther || event.choiceOperation === 'assign' ? '' : roleName, targets, who);
}

type Choice = Extract<JournalEvent, { type: 'choice.made' | 'choice.passed' }>;

/** One action may restart after an illegal allocation. Indexes always refer to
 * the latest target list, never to the order in which identities are sent. */
export function assignmentChoices(choices: readonly Choice[]) {
  const at = choices.findLastIndex(item => item.type === 'choice.made' && item.choiceOperation === 'assign' && 'seats' in item.selection);
  const first = choices[at];
  if (first?.type !== 'choice.made' || !('seats' in first.selection) || !first.selection.seats.length
    || !choices.every(item => item.choiceOperation === 'assign' && item.chooserSeat === first.chooserSeat && item.displayRole === first.displayRole)) return;
  const seats = first.selection.seats;
  const roles: string[] = [];
  for (const item of choices.slice(at + 1)) {
    if (item.type !== 'choice.made' || !('role' in item.selection)
      || item.choiceIndex !== roles.length + 1 || item.choiceTotal !== seats.length) return;
    roles.push(item.selection.role);
  }
  return { seats, roles };
}

/** Merges multi-step choices (e.g. Gambler/Cerenovus/Pit-Hag player+role, or Shabaloth/Po sequential targets) into one clause. */
export function combinedChoicesClause(
  choices: readonly Choice[],
  reader: JournalReader,
  actorOverride?: string,
): string | undefined {
  if (!choices.length) return undefined;
  const first = choices[0]!;
  if (first.choiceOperation === 'assign') {
    const plan = assignmentChoices(choices);
    if (plan) {
      const who = actorOverride ?? subject(first.chooserSeat, first.displayRole, reader);
      const { seats, roles } = plan;
      if (seats.every((seat, i) => roles[i] && seatShowsRole(reader, seat, roles[i]!)))
        return `${who}指定${joinNames(seats, reader)}为爪牙`;
      const pairs = roles.map((role, i) => `${seatName(seats[i]!, reader)}为${journalRoleName(role)}`);
      const rest = seats.slice(roles.length);
      if (rest.length) pairs.push(`${joinNames(rest, reader)}为爪牙`);
      return `${who}指定${pairs.join('，')}`;
    }
  }
  if (choices.length === 1) return choiceText(first, reader, actorOverride);
  const sameChooser = choices.every(item => item.chooserSeat === first.chooserSeat && item.displayRole === first.displayRole);
  if (!sameChooser || choices.some(item => item.choiceContext || item.grantedByOther || item.choiceOperation && item.choiceOperation !== 'kill'))
    return choices.map(item => sentence(choiceText(item, reader))).join('').replace(/。$/u, '');
  const who = actorOverride ?? subject(first.chooserSeat, first.displayRole, reader);
  const roleName = journalRoleName(first.displayRole);
  const name = (seat: number) => seat === first.chooserSeat ? '自己' : seatName(seat, reader);

  if (choices.length === 2 && first.type === 'choice.made' && 'seats' in first.selection && first.selection.seats.length === 1
    && choices[1]!.type === 'choice.made' && 'role' in choices[1]!.selection) {
    const targetLabel = name(first.selection.seats[0]!);
    const selectedRole = journalRoleName(choices[1]!.selection.role);
    if (roleName === '赌徒') {
      const seat = first.selection.seats[0]!;
      const guess = seat === first.chooserSeat ? '自己' : seatName(seat, reader, choices[1]!.selection.role);
      return `${who}猜测${guess}是${selectedRole}`;
    }
    if (roleName === '洗脑师') return `${who}选择使${targetLabel}疯狂地证明自己是${selectedRole}`;
    if (roleName === '麻脸巫婆') return `${who}选择将${targetLabel}变为${selectedRole}`;
    return `${who}选择了${targetLabel}与${selectedRole}`;
  }

  if (choices.every((item): item is Extract<JournalEvent, { type: 'choice.made' }> & { selection: { seats: number[] } } =>
    item.type === 'choice.made' && 'seats' in item.selection && item.selection.seats.length > 0)) {
    const allSeats = choices.flatMap(item => item.selection.seats);
    const targets = joinList(allSeats.map(name));
    return tableChoiceText(first, who, targets) ?? playerChoiceVerb(roleName, targets, who);
  }

  return choices.map(item => sentence(choiceText(item, reader, actorOverride))).join('').replace(/[。]+$/u, '');
}

export function changedStatus(event: Extract<JournalEvent, { type: 'status.changed' }>, reader: JournalReader): string {
  const name = (seat: number) => seatName(seat, reader);
  if (getCopy().english) {
    const changes = [
      event.before.drunk !== event.after.drunk && (event.after.drunk ? 'became drunk' : 'became sober'),
      event.before.poisoned !== event.after.poisoned && (event.after.poisoned ? 'was poisoned' : 'became healthy'),
      event.before.alive !== event.after.alive && event.after.alive !== undefined && (event.after.alive ? 'was resurrected' : 'died'),
    ].filter(Boolean);
    return name(event.seat) + ' ' + (changes.join(' and ') || 'had no change of status');
  }
  const bothRecovered = event.before.drunk && !event.after.drunk && event.before.poisoned && !event.after.poisoned;
  const changes = bothRecovered
    ? ['已醒酒并解毒']
    : [
        event.before.drunk !== event.after.drunk ? event.after.drunk ? '醉酒' : '已醒酒' : '',
        event.before.poisoned !== event.after.poisoned ? event.after.poisoned ? '中毒' : '已解毒' : '',
      ].filter(Boolean);
  if (event.before.alive !== event.after.alive && event.after.alive !== undefined) {
    changes.push(event.after.alive ? '复活' : '死亡');
  }
  return `${name(event.seat)}${changes.join('，') || '状态未变'}`;
}

function answerText(answer: Extract<JournalEvent, { type: 'ruling.made' }>['answer'], reader: JournalReader): string {
  const name = (seat: number) => seatName(seat, reader);
  if (answer === undefined) return '已完成';
  if (typeof answer === 'boolean') return answer ? '是' : '否';
  if (typeof answer === 'string') return journalRoleName(answer);
  if (typeof answer === 'number') return String(answer);
  if (Array.isArray(answer)) return answer.map(value => typeof value === 'number' ? name(value) : Array.isArray(value) ? value.map(id => journalRoleName(id)).join('、') : journalRoleName(value)).join('、') || '未选择';
  if ('message' in answer) return informationText(answer.message, undefined, reader);
  if ('planId' in answer) return '已确认本次信息方案';
  if ('type' in answer) return informationText(answer, undefined, reader);
  if ('seat' in answer && 'role' in answer) return `${name(answer.seat)}获得${journalRoleName(answer.role)}的能力`;
  const teams = { townsfolk: '镇民', outsider: '外来者', minion: '爪牙', demon: '恶魔', traveler: '旅行者', fabled: '传奇角色' };
  return ['role' in answer && answer.role && journalRoleName(answer.role), 'team' in answer && answer.team && teams[answer.team], 'alignment' in answer && answer.alignment && factionName(answer.alignment)].filter(Boolean).join('、') || '未指定身份';
}

export function registrationClause(event: Extract<JournalEvent, { type: 'registration.resolved' }>, reader: JournalReader, inline = false): string {
  const name = (seat: number) => seatName(seat, reader);
  const unchanged = JSON.stringify(event.before) === JSON.stringify(event.after);
  const beforeRole = 'role' in event.before ? event.before.role : undefined;
  const targetWho = subject(event.seat, beforeRole, reader);
  const after = event.after;
  const teamNames: Record<string, string> = { townsfolk: '镇民', outsider: '外来者', minion: '爪牙', demon: '恶魔', traveler: '旅行者', fabled: '传奇' };
  const value = event.reading === 'alignment' && 'alignment' in after
    ? factionName(after.alignment)
    : 'team' in after && (event.reading === 'team' || ('role' in after && after.role === beforeRole && 'team' in event.before && event.before.team !== after.team))
      ? teamNames[after.team] ?? after.team
    : 'role' in after
      ? journalRoleName(after.role)
      : [after.drunk ? '醉酒' : '清醒', after.poisoned ? '中毒' : '未中毒'].join('、');
  const purpose = event.query?.purpose === 'balloonistPrevious' ? '上次比较（当前登记）：' : event.query?.purpose === 'balloonistCandidate' ? '本次候选：' : '';
  if (unchanged) return '';
  if (getCopy().english) {
    const types: Record<string, string> = { 镇民: 'a Townsfolk', 外来者: 'an Outsider', 爪牙: 'a Minion', 恶魔: 'a Demon', 旅行者: 'a Traveller', 传奇: 'a Fabled' };
    const reading = event.reading === 'alignment' && 'alignment' in after ? after.alignment
      : 'role' in after ? (types[value] ?? 'the ' + getCopy().label(value))
      : (after.drunk ? 'drunk' : 'sober') + ' and ' + (after.poisoned ? 'poisoned' : 'healthy');
    const prefix = event.query?.purpose === 'balloonistPrevious' ? 'Previous comparison: ' : event.query?.purpose === 'balloonistCandidate' ? 'Current candidate: ' : '';
    return prefix + name(event.seat) + ' registers as ' + reading
      + (inline || event.askerSeat === null ? '' : ' to ' + name(event.askerSeat)) + (inline ? '' : '.');
  }
  const observer = event.query?.abilityRole;
  if ((beforeRole === 'politician' || beforeRole === 'zealot') && event.reading === 'alignment' && (observer === 'legion' || observer === 'vizier'))
    return `本次投票中，${journalRoleName(observer)}将${targetWho}视为${value}${inline ? '' : '。'}`;
  if (inline) return `${purpose}本次查验中，${targetWho}被视为${value}`;
  return `${purpose}${event.askerSeat === null ? '本次判定' : `${name(event.askerSeat)}的查验`}中，${targetWho}被视为${value}。`;
}

export function voteCastClause(event: Extract<JournalEvent, { type: 'vote.cast' | 'vote.handsShown' }>, reader: JournalReader): string {
  const yes = event.casts.filter(cast => cast.inFavor);
  const ghosts = event.casts.filter(cast => 'deadVoteConsumed' in cast && cast.deadVoteConsumed);
  if (!event.casts.length) return '无人参与投票';
  const ghostNote = ghosts.length ? `（${joinSubjects(ghosts.map(cast => cast.voter), reader)}消耗亡者票）` : '';
  return yes.length ? `${joinSubjects(yes.map(cast => cast.voter), reader)}举手赞成${ghostNote}` : `无人举手赞成${ghostNote}`;
}

export function voteSettledText(
  event: Extract<JournalEvent, { type: 'vote.settled' }>,
  reader: JournalReader,
  cast?: Extract<JournalEvent, { type: 'vote.cast' }>,
  includeNomination = true,
  legion = false,
): string {
  const name = (seat: number) => seatName(seat, reader);
  if (legion) {
    const lead = includeNomination ? `${subject(event.nominator, undefined, reader)}提名${name(event.nominee)}` : `对${name(event.nominee)}的提名`;
    const hands = cast && !reader.settlement ? `，${voteCastClause(cast, reader)}` : '';
    return `${lead}${hands}。军团在场，无善良玩家投赞成票，本次提名作废。`;
  }
  const lead = includeNomination ? `${subject(event.nominator, undefined, reader)}提名${name(event.nominee)}` : name(event.nominee);
  const hands = cast && !reader.settlement ? `。${voteCastClause(cast, reader)}，共` : includeNomination ? '，得' : '得';
  const tally = `${lead}${hands}${event.votes}票`;
  if (event.invalidated) return `${tally}，提名作废。`;
  if (!event.tied && event.result !== 'passed' && event.votes < event.threshold)
    return `${tally}，未达到${event.threshold}票门槛。`;
  const outcome = event.tied ? '与此前最高票持平' : event.result === 'passed'
    ? cast && !reader.settlement ? '被提名者暂列处决候选' : '暂列处决候选'
    : '未超过此前最高票';
  return `${tally}（门槛${event.threshold}票），${outcome}。`;
}

export function compactEntry(entry: JournalEntry, reader: JournalReader = {}): string {
  const name = (seat: number) => seatName(seat, reader);
  const information = (message: GameInformation, recipient?: number) => informationText(message, recipient, reader);
  const event = entry.event;
  const who = subject(entry.actorSeat, 'role' in event ? event.role : undefined, reader);
  const target = 'targetSeat' in event && event.targetSeat !== undefined ? name(event.targetSeat) : '';
  switch (event.type) {
    case 'phrase.triggered': {
      const what = event.phraseKey.startsWith('mezepheles.word:') ? '秘密词' : '秘密短语';
      return `${name(event.player)}${event.channel === 'public' ? '公开' : '私下'}说出了${what}${event.count > 1 ? `（${event.count}次）` : ''}。`;
    }
    case 'information.rulingRecorded': return '说书人确认了信息依据。';
    case 'interaction.applied': return renderJournalEntry(entry, name);
    case 'ability.announced': return sentence(announcementText(event, seat => reader.selfSeat === seat ? '你' : name(seat)));
    case 'attack.declared': {
      if (event.kind === 'charge') return who + '选择蓄力。';
      if (event.kind === 'pass') return who + '放弃袭击。';
      const targets = joinList([...event.targets.map(seat => seat === entry.actorSeat ? '自己' : name(seat)),
        ...event.selectedRole ? [journalRoleName(event.selectedRole)] : []]);
      return `${who}选择袭击${targets}。`;
    }
    case 'game.started': return '对局开始。';
    case 'game.ended': return renderJournalEntry(entry, name);
    case 'phase.changed':
      if (event.stage === 'dusk' || event.phase === 'night') return '入夜了。';
      return event.stage === 'dawn' ? '天亮了，昨夜无人死亡。' : '天亮了。';
    case 'public.claim': {
      const claim = event.claim;
      const actor = subject(event.seat, undefined, reader);
      const asRole = (role: string) => seatShowsRole(reader, event.seat, role)
        ? actor : `${actor}以${journalRoleName(role)}身份`;
      switch (claim.type) {
        case 'slayer': return `${asRole('slayer')}向${name(claim.target)}开枪。`;
        case 'moonchild': return `${asRole('moonchild')}公开选择${name(claim.target)}。`;
        case 'statement': return quotedClaim(actor + '声明', claim.text);
        case 'roleGuess':
          if (reader.storyteller && claim.ability === 'damsel' && claim.guesses.length === 1) {
            return `${actor}公开猜测落难少女是${name(claim.guesses[0]!.target.seat)}。`;
          }
          return `${actor}公开猜测${claim.guesses.map(guess => `${name(guess.target.seat)}是${journalRoleName(guess.role)}`).join('，')}。`;
        case 'teamGuess': return `${actor}公开猜测${claim.guesses.map(guess => `${name(guess.target.seat)}是${guess.team === 'demon' ? '恶魔' : '爪牙'}`).join('，')}。`;
        case 'custom': {
          const table = tableClaimText(claim, actor, seat => seat === event.seat ? '自己' : name(seat), seatShowsRole(reader, event.seat, claim.tag));
          if (table) return table;
          const action = anonymousClaimText(claim, name, journalRoleName);
          if (action) return actor + action + '。';
          if (claim.tag.startsWith('alchemist-')) return renderJournalEntry(entry, seat => seat === event.seat ? actor : name(seat));
          const klutzSeat = claim.tag === 'klutz' && Number.isSafeInteger(Number(claim.text)) && Number(claim.text) > 0 ? Number(claim.text) : undefined;
          if (klutzSeat !== undefined) return `${asRole('klutz')}公开选择${name(klutzSeat)}。`;
          if (claim.tag === 'psychopath' && Number.isSafeInteger(Number(claim.text)) && Number(claim.text) > 0) return `${asRole('psychopath')}公开选择杀害${name(Number(claim.text))}。`;
          if (claim.tag === 'cultleader') return `${asRole('cultleader')}邀请所有玩家加入教派。`;
          if (claim.tag === 'geling') return `${asRole('geling')}邀请所有玩家观看演出。`;
          if (claim.tag === 'yishi' && claim.text) return `${asRole('yishi')}公开声明${journalRoleName(claim.text)}在场。`;
          if (claim.tag === 'goblin') return `${actor}公开宣称自己是哥布林。`;
          if (claim.tag === 'gossip' && claim.text) return quotedClaim(actor + '公开造谣', claim.text);
          return `${actor}声明「${claim.tag}」${claim.text === undefined ? '' : `并称「${claim.text}」`}。`;
        }
      }
    }
    case 'declaration.resolved': return `${subject(event.actor, undefined, reader)}向${name(event.target)}开枪，${event.died ? '对方死亡' : '无人死亡'}。`;
    case 'group-choice.resolved': return sentence(groupChoiceClause(event, seat => seat === reader.selfSeat ? '你' : name(seat)));
    case 'nomination.made': return `${subject(event.nominator, undefined, reader)}提名了${name(event.nominee)}。`;
    case 'vote.completed': return `${subject(event.nominator, undefined, reader)}提名${name(event.nominee)}。投票结束，计票结果保密。`;
    case 'vote.handsShown': return `公开表决是否处决${name(event.nominee)}，${voteCastClause(event, reader)}。`;
    case 'vote.cast': return `表决是否处决${name(event.nominee)}，${voteCastClause(event, reader)}。`;
    case 'vote.settled': return voteSettledText(event, reader);
    case 'execution.resolved': return event.seat === 0 ? renderJournalEntry(entry, name) : `${subject(event.seat, undefined, reader)}被处决${event.died ? '并死亡' : '，但未死亡'}。`;
    case 'choice.made': case 'choice.passed': return sentence(choiceText(event, reader));
    case 'information.received': {
      const person = subject(event.recipientSeat, event.displayRole, reader);
      const message = event.actualMessage;
      if (getCopy().english) {
        const text = renderInformation(message, name);
        return event.recipientSeat === reader.selfSeat ? text : name(event.recipientSeat) + ' received “' + text + '”';
      }
      if (isAmnesiacInformation(message)) return amnesiacSummary(person, message, name);
      if (message.type === 'nightWake') return `${person}看到${name(message.seat)}醒来。`;
      if (message.type === 'preacherChosen') return `${person}被传教士选中，失去了能力。`;
      if (message.type === 'balloonistPlayer' || message.type === 'bingbiPlayer') return `${person}得知的玩家是${name(message.player.seat)}。`;
      if (message.type === 'madnessAlignment') return `${person}须疯狂地证明${name(message.player.seat)}属于${factionName(message.alignment)}阵营。`;
      if (message.type === 'roleInPlay' && event.displayRole?.toLowerCase() === 'alchemist') {
        return sentence(alchemistReceipt(message.role, person));
      }
      if (message.type === 'abilityGrant') return `${person}${message.direction === 'given' ? '授予' : '获得'}了${journalRoleName(message.role)}的能力。`;
      if (message.type === 'identity') {
        if (reader.storyteller && event.channel === 'setup' && reader.eventRoles?.get(event.recipientSeat) === 'marionette'
          && message.role !== 'marionette')
          return `${name(event.recipientSeat)}收到的认知身份是${journalRoleName(message.role)}，属于${factionName(message.alignment)}阵营。`;
        if (event.channel === 'ability') {
          return event.recipientSeat === reader.selfSeat
            ? `${person}收到的信息是「${information(message, event.recipientSeat)}」。`
            : `${person}通过能力获知身份：${journalRoleName(message.role)}，属于${factionName(message.alignment)}阵营。`;
        }
        return event.recipientSeat === reader.selfSeat
          ? sentence(information(message, event.recipientSeat))
          : `${person}收到的身份是${journalRoleName(message.role)}，属于${factionName(message.alignment)}阵营。`;
      }
      if (message.type === 'playerRole' && journalRoleName(event.displayRole ?? '') === '祖母') {
        return `${person}得知，${event.recipientSeat === reader.selfSeat ? '你的' : ''}孙子是${name(message.player.seat)}，角色是${journalRoleName(message.role)}。`;
      }
      return `${person}得知，${informationText(message, event.recipientSeat, reader, event.displayRole)}。`;
    }
    case 'grimoire.display': {
      const person = subject(event.recipientSeat, undefined, reader);
      return { authorized: `${person}获准查看魔典。`, opened: `${person}查看了魔典。`, collapsed: `${person}收起了魔典。`, ended: `${person}查看魔典的权限已结束。` }[event.state];
    }
    case 'action.started': return `${who}开始${event.mode === 'simulated' ? '模拟' : ''}${abilityLabel(event.abilityKey)}。`;
    case 'action.resolved': {
      if (event.reason === 'vortox') return '';
      if (event.role === 'limao' && event.abilityKey === 'prince' && event.outcome === 'scheduled' && target)
        return `若${target}今夜被邪恶角色杀死，${who}与其交换角色。`;
      if (event.reason === 'nightSuppressed' && event.role === 'yaggababble') return `${who}遭到驱魔，无法杀人。`;
      if (event.abilityKey === 'madness') {
        return event.outcome === 'scheduled'
          ? `${who}触发疯狂，${target || '目标玩家'}将被立即处决。`
          : `经疯狂判定，${target || '目标玩家'}未被处决。`;
      }
      const action = abilityLabel(event.abilityKey);
      const scheduled = event.abilityKey === 'poison' ? '将在后续夜晚结算' : '尚待结算';
      const outcome = { effective: '已完成', ineffective: '无效', noChange: '未生效', passed: '已放弃', scheduled }[event.outcome];
      const reasonLabel = event.reason === 'notTownsfolk'
        ? (event.role === 'virgin' ? '提名者未被视为镇民' : '目标未被视为镇民')
        : event.reason ? ({
            impaired: '醉酒或中毒', simulated: '模拟能力',
            abilityGained: '已获得角色能力', notDemon: '目标未被视为恶魔', notDead: '目标仍存活',
          }[event.reason] ?? event.reason) : '';
      const reason = reasonLabel ? `（${reasonLabel}）` : '';
      if (!target && event.outcome === 'passed') return `${who}放弃了${action}${reason}。`;
      if (!target && event.outcome === 'effective') return `${who}完成了${action}${reason}。`;
      if (target && event.outcome === 'effective' && event.abilityKey === 'curse') return `${who}诅咒了${target}${reason}。`;
      if (target && event.outcome === 'effective' && event.abilityKey === 'master') return `${who}选定${target}为主人${reason}。`;
      return `${who}${target ? `对${target}的` : '的'}${action}${outcome}${reason}。`;
    }
    case 'death.resolved': return sentence(deathOutcomeClause(event, entry.actorSeat, reader, false));
    case 'life.changed': case 'life.announced': return getCopy().english ? name(event.seat) + (event.alive ? ' was resurrected.' : ' died.') : `${subject(event.seat, undefined, reader)}${event.alive ? '复活' : '死亡'}。`;
    case 'status.changed': return getCopy().english ? changedStatus(event, reader) + '.' : sentence(changedStatus(event, reader));
    case 'effect.changed': return sentence(effectClause(event,
      event.sourceSeat === null ? '说书人' : subject(event.sourceSeat, event.role, reader), name(event.targetSeat), event.sourceSeat === event.targetSeat));
    case 'privateState.changed': return sentence(privateStateClause(event, subject(event.ownerSeat, event.role, reader),
      event.ownerSeat === event.targetSeat && event.state === 'active' ? '自己' : target));
    case 'identity.changed': return sentence(identityClause(event, reader));
    case 'alignment.changed': return getCopy().english ? name(event.seat) + ' changed from ' + event.before + ' to ' + event.after + '.' : `${name(event.seat)}由${factionName(event.before)}转为${factionName(event.after)}。`;
    case 'registration.resolved': return registrationClause(event, reader);
    case 'ruling.made': {
      if (event.abilityKey === 'extraDeaths') return renderJournalEntry(entry, name);
      if (event.role === 'marionette' && event.rule === 'chooseRole' && event.abilityKey === 'decision' && typeof event.answer === 'string')
        return `说书人为${who}指定的认知身份是${journalRoleName(event.answer)}。`;
      if (event.abilityKey === 'statement' && typeof event.answer === 'boolean') {
        return `说书人裁定${who}今日的公开声明为「${event.answer ? '真' : '假'}」。`;
      }
      if (event.abilityKey === 'madness' && typeof event.answer === 'boolean') {
        return `说书人裁定${event.answer ? '处决' : '不处决'}${who}。`;
      }
      if (event.answer === undefined) return `说书人已裁定${who}的行动。`;
      const answer = event.rule === 'chooseAlignment' && (event.answer === 'good' || event.answer === 'evil') ? factionName(event.answer) : answerText(event.answer, reader);
      if (event.answer === true) return `说书人确认了${who}的${abilityLabel(event.abilityKey)}。`;
      return `说书人为${who}选定「${answer}」。`;
    }
    case 'setup.applied':
      if (event.rule === 'redHerring') return `说书人指定${target}为${who}的占卜干扰项。`;
      if (event.rule === 'disguise' && event.selectedRole) return `说书人指定${journalRoleName(event.selectedRole)}为${who}的认知身份。`;
      if (event.countDelta !== undefined) return `因${who}在场，本局外来者数量${event.countDelta >= 0 ? '增加' : '减少'}${Math.abs(event.countDelta)}名。`;
      return `${who}完成了开局设置${target ? `，目标是${target}` : ''}。`;
    case 'rule.applied':
      if (event.redirect) {
        const { chooserSeat, sourceSeat, sourceRole, seat } = event.redirect;
        if (sourceSeat === seat && seatShowsRole(reader, seat, sourceRole))
          return `${name(chooserSeat)}原选${target}，实际目标改为${name(seat)}。`;
        const source = seatShowsRole(reader, sourceSeat, sourceRole) ? name(sourceSeat) : `${name(sourceSeat)}的${journalRoleName(sourceRole)}`;
        return `${name(chooserSeat)}原选${target}，因${source}改为${name(seat)}。`;
      }
      if (event.rule === 'nightInterrupted') return `${who}阻止了${target}发动能力。`;
      if (event.rule === 'system-information-requested') return '';
      if (event.rule === 'appearedDead') return `${who}假死，实际仍然存活。`;
      if (event.rule === 'ballotAdjusted' && event.role === 'butler' && event.targetSeat === entry.actorSeat
        && event.votesBefore && event.votesAfter === 0) return `主人未投票，${who}的举手不计票。`;
      if (event.rule === 'ballotAdjusted') return event.votesBefore === undefined || event.votesAfter === undefined
        ? `因${who}的能力，本轮${target ? `${target}的` : ''}票重已调整。`
        : `因${who}的能力，本轮${target}的票由${event.votesBefore}票改为${event.votesAfter}票。`;
      if (event.rule === 'abilityConsumed') return `${who}已用过本局唯一一次能力。`;
      if (event.rule === 'immediateExecution') return `${target}因${who}的能力被立即处决。`;
      if (event.rule === 'redirect') return `${who}的死亡转移给${target}。`;
      if (event.rule === 'nominationInvalidated') return `因${who}的能力，本轮对${target}的提名作废。`;
      if (event.winner) {
        const detail = verdictReasonText(event.rule, event.winner);
        return detail
          ? `${detail}，${factionName(event.winner)}阵营获胜。`
          : `${who}的胜负条件触发，${factionName(event.winner)}阵营获胜。`;
      }
      return renderJournalEntry(entry, name);
  }
}
