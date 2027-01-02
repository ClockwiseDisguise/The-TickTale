import { demonNotice, JOURNAL_CATEGORIES, type GameInformation, type JournalCategory, type JournalEntry, type JournalEvent } from '@ticktale/core';
import { getCopy } from '../../../shared/i18n';
import { renderInformation } from './localizedInformation';
import { alchemistReceipt, isAmnesiacInformation, isFormulaOnly, unhandledInformation } from '@ticktale/characters/reference';
import { journalRoleId, journalRoleName } from '@ticktale/characters/journal-text';
import type { NightInformation } from '../night/types';

export { journalAudience, journalRoleId, journalRoleName, renderJournalEntry } from '@ticktale/characters/journal-text';
export { renderInformation };

export function journalPhase(entry: JournalEntry) {
  const night = entry.phase === 'night';
  return getCopy().phase(night, night ? entry.day + 1 : Math.max(1, entry.day));
}

export { JOURNAL_CATEGORIES };
export const JOURNAL_CATEGORY_NAMES: Record<JournalCategory, string> = {
  process: '对局进程', publicAction: '公开行动', ability: '角色行动', state: '状态变化', ruling: '说书裁定',
};
export const JOURNAL_EVENT_NAMES: Record<JournalEvent['type'], string> = {
  'group-choice.resolved': '群体选择',
  'vote.completed': '投票完成', 'vote.handsShown': '公开举手',
  'phrase.triggered': '发言确认',
  'information.rulingRecorded': '信息裁量依据', 'interaction.applied': '角色互动', 'attack.declared': '攻击声明',
  'ability.announced': '能力公告',
  'declaration.resolved': '声明结果', 'grimoire.display': '魔典展示',
  'game.started': '开局', 'game.ended': '结束', 'phase.changed': '阶段变化',
  'public.claim': '公开声明', 'nomination.made': '提名', 'vote.cast': '投票', 'vote.settled': '计票', 'execution.resolved': '处决',
  'choice.made': '玩家选择', 'choice.passed': '放弃选择', 'information.received': '信息送达',
  'action.started': '行动开始', 'action.resolved': '行动结果', 'death.resolved': '死亡结算',
  'life.changed': '生死变化', 'life.announced': '生死公告', 'effect.changed': '效果变化', 'status.changed': '状态变化',
  'privateState.changed': '角色状态', 'identity.changed': '角色变化', 'ruling.made': '说书裁定',
  'alignment.changed': '阵营变化',
  'registration.resolved': '身份判定', 'setup.applied': '设置调整', 'rule.applied': '规则触发',
};
const defaultName = (seat: number) => getCopy().seat(seat);
const playerIds = (players: readonly { seat: number }[]) => players.map(player => String(player.seat));

export function personalJournalEntries(entries: readonly JournalEntry[], selfSeat: number | undefined): JournalEntry[] {
  return entries.filter(entry => entry.audience.kind === 'seat' && entry.audience.seat === selfSeat);
}
export function ownInformationEntries(entries: readonly JournalEntry[], selfSeat: number | undefined) {
  return entries.filter((entry): entry is JournalEntry & { event: Extract<JournalEvent, { type: 'information.received' }> } => entry.event.type === 'information.received' && entry.event.recipientSeat === selfSeat);
}
export function informationReceipt(entry: JournalEntry & { event: Extract<JournalEvent, { type: 'information.received' }> }, epoch: string, name = defaultName): NightInformation {
  const { actualMessage: message, displayRole, channel } = entry.event;
  const base: NightInformation = { id: `${epoch}:${entry.id}`, eventId: entry.id, channel, messageType: message.type, ...(entry.actionId ? { actionId: entry.actionId } : {}), sourceRoleId: displayRole ? journalRoleId(displayRole) : '', sourceLabel: displayRole ? undefined : getCopy().label('收到的信息'), round: entry.phase === 'night' ? entry.day + 1 : Math.max(1, entry.day), phaseKey: `${entry.phase === 'night' ? 'N' : 'D'}${entry.phase === 'night' ? entry.day + 1 : Math.max(1, entry.day)}`, phaseLabel: journalPhase(entry), playerIds: [], text: renderInformation(message, name) };
  return informationContent(message, { ...base, ...(channel === 'setup' && message.type === 'identity' && entry.day === 0 && !entry.actionId ? { initialIdentity: true as const } : {}) });
}
export function wraithState(active: boolean) {
  return active ? '已恢复能力，夜间可以睁眼' : '已失去能力，夜间请保持闭眼';
}

export function informationContent(message: GameInformation, base: NightInformation): NightInformation {
  if (isAmnesiacInformation(message)) return base;
  switch (message.type) {
    case 'nightWake': return { ...base, playerIds: [String(message.seat)] };
    case 'abilityState': return !message.permanent && base.sourceRoleId.toLowerCase() === 'wraith'
      ? { ...base, text: getCopy().english ? (message.active ? 'Your ability is back. You may open your eyes at night.' : 'You have lost your ability. Keep your eyes closed at night.') : getCopy().label('你' + wraithState(message.active) + '。') } : base;
    case 'alignment': return { ...base, alignment: message.alignment };
    case 'langzhongWord': case 'secretWord': return { ...base, text: message.word };
    case 'secretPhrase': return { ...base, text: message.phrase };
    case 'permanentCaretaker': case 'preacherChosen': case 'tableNotice': return base;
    case 'villageIdiotAlignment': return { ...base, playerIds: [String(message.player.seat)], alignment: message.alignment };
    case 'puzzlemasterDemon': case 'bountyHunterPlayer': case 'madnessAlignment': case 'balloonistPlayer':
    case 'bingbiPlayer': case 'stewardPlayer': case 'highPriestessPlayer': case 'choirboyDemon':
      return { ...base, playerIds: [String(message.player.seat)] };
    case 'abilityChoice': case 'demonKillerAmongTwo': case 'noblePlayers': case 'dianxiaoerGuests': case 'knightPlayers':
      return { ...base, playerIds: playerIds(message.players) };
    case 'kingKnown': case 'nightwatchmanKnown': return { ...base, sourceRoleId: '', sourceLabel: getCopy().label('收到的信息'), playerIds: [String(message.player.seat)] };
    case 'heshangTriggered': case 'chongfeiException': return { ...base, text: renderInformation(message) };
    case 'yishiAnswer': return { ...base, roleId: journalRoleId(message.role), value: message.yes };
    case 'gudiaoRole': case 'tixingguanRole': case 'kingRole': return { ...base, roleId: journalRoleId(message.role) };
    case 'qintianjianDirection': case 'shugenjaDirection': return { ...base, value: message.direction };
    case 'generalAdvantage': return { ...base, value: message.advantage };
    case 'fishermanAdvice': return { ...base, text: message.advice };
    case 'dreamerRoles': return { ...base, playerIds: [String(message.player.seat)], roleIds: [message.goodRole, message.evilRole].map(journalRoleId) };
    case 'abilityMalfunctionCount': case 'jugglerCount': return { ...base, value: message.count };
    case 'demonVoted': case 'yinlurenHit': case 'zhifuDeath': case 'minionNominated': return { ...base, value: message.yes };
    case 'sameAlignment': case 'demonAmongTwo': return { ...base, playerIds: playerIds(message.players), value: message.yes };
    case 'artistAnswer': return { ...base, ...(message.answer === 'unknown' ? { text: getCopy().label('我不知道') } : {}), value: message.answer === 'unknown' ? undefined : message.answer === 'yes' };
    case 'savantStatements': return base;
    case 'madness': return { ...base, roleId: journalRoleId(message.role) };
    case 'identity': return { ...base, sourceRoleId: journalRoleId(message.role), roleId: journalRoleId(message.role), alignment: message.alignment };
    case 'wokeCount': case 'evilNeighborPairs': case 'evilNeighborCount': case 'demonMinionDistance': case 'deadEvilCount': return { ...base, value: message.count };
    case 'yinyangshiRoles': case 'fangshiRoles': case 'outsiderRoles': return { ...base, roleIds: message.roles.map(journalRoleId) };
    case 'lunaticChoice': return { ...base, playerIds: [String(message.player.seat), ...playerIds(message.targets)], ...(message.roles?.length ? { roleIds: message.roles.map(journalRoleId) } : {}) };
    case 'twoPlayersOneRole': return { ...base, playerIds: playerIds(message.players), roleId: journalRoleId(message.role) };
    case 'playerRole': case 'executedRole': return { ...base, playerIds: [String(message.player.seat)], roleId: journalRoleId(message.role) };
    case 'noTownsfolk': case 'noOutsiders': case 'noMinions': case 'noExecutionToday': return { ...base, empty: true };
    case 'roleInPlay': return { ...base, roleId: journalRoleId(message.role),
      ...(base.sourceRoleId.toLowerCase() === 'alchemist' ? { text: getCopy().english ? 'Your formula is the ' + getCopy().label(journalRoleName(message.role)) + (isFormulaOnly(message.role) ? '. You do not have its ability.' : '. You have its ability.') : getCopy().label(alchemistReceipt(message.role) + '。') } : {}) };
    case 'abilityGrant': return { ...base, roleId: journalRoleId(message.role), grantDirection: message.direction };
    case 'alignmentPlayers': return { ...base, alignment: message.alignment, playerIds: playerIds(message.players) };
    case 'teamRecognition': {
      const demonIds = playerIds(message.demons);
      if (demonNotice(message)) return { ...base, sourceLabel: '恶魔信息',
        recognition: { demonOnly: true, demonId: '', demonIds, audience: 'minions', minionIds: [] } };
      if (message.audience === 'demon' && (message.groupRole === 'legion' || base.sourceRoleId.toLowerCase() === 'legion')) {
        return { ...base, sourceRoleId: 'Legion', sourceLabel: getCopy().label('邪恶互认'), text: getCopy().label('同组军团玩家'), playerIds: demonIds };
      }
      return { ...base, sourceLabel: getCopy().label('邪恶互认'), recognition: { demonId: '', demonIds, audience: message.audience, ...(message.audience === 'demon' && message.marionetteSeats ? { marionetteIds: message.marionetteSeats.map(String) } : {}), minionIds: playerIds(message.minions) } };
    }
    case 'evilRecognition': return { ...base, sourceLabel: getCopy().label('邪恶互认'), recognition: { demonId: String(message.demon.seat), minionIds: playerIds(message.minions) } };
    case 'demonBluffs': return { ...base, sourceLabel: '恶魔伪装', roleIds: message.bluffs.map(journalRoleId) };
    default: return unhandledInformation(message);
  }
}
