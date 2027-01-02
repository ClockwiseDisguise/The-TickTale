import { getCopy } from '../../../shared/i18n';
import type { NightAction, RoomSnapshot } from '../model';
import { playerName } from '../text/playerName';
import { renderInformation, wraithState } from '../journal/journalRendering';
import { rolePresentation } from './roleCopy';
import { isAmnesiacKind, receiptPrompt } from '../amnesiac/copy';
import { roomRoleById } from '../../../shared/roles/roomCatalog';
import { isFormulaOnly } from '@ticktale/characters/reference';

const record = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const normalized = (id: string) => id.replaceAll('-', '').toLowerCase();

/** All values here are already in the recipient's receipt; no role truth or live rule is queried. */
export function receiptCopy(action: NightAction, viewer: 'player' | 'storyteller', snapshot?: RoomSnapshot, live = false, shown = false): string | undefined {
  const { english, label, seat: seatLabel } = getCopy();
  const info = action.information;
  if (!info) return undefined;
  // The token already displays the received value. Give it a question or
  // caption, including in the storyteller's read-only view.
  if (info.value !== undefined && !info.playerIds.length) {
    switch (info.messageType) {
      case 'evilNeighborPairs': return label('相邻邪恶玩家的对数');
      case 'evilNeighborCount': return label('相邻存活玩家中的邪恶人数');
      case 'demonMinionDistance': return label('恶魔与最近爪牙之间的距离');
      case 'deadEvilCount': return label('死亡玩家中的邪恶人数');
      case 'jugglerCount': return label('昨天猜对的数量');
      case 'abilityMalfunctionCount': return label('因其他角色而能力异常的人数');
      case 'shugenjaDirection': return label('最近的邪恶玩家所在方向');
      case 'minionNominated': return label('今天是否有爪牙发起提名？');
      case 'zhifuDeath': return label('今天白天及今晚是否有外来者、爪牙或恶魔死亡？');
      case 'yinlurenHit': return label('今晚是否有人被邪恶玩家的能力选择或影响？');
      case 'demonVoted': return label('今天是否有恶魔投票？');
    }
  }
  const name = (id: string) => {
    const seat = snapshot?.seats.find(seat => seat.id === id || String(seat.number) === id);
    return seat ? playerName(seat.number, seat.name) : /^\d+$/.test(id) ? seatLabel(id) : label('该玩家');
  };
  const role = (id: string | undefined) => {
    const known = roomRoleById(id)?.name || snapshot?.roles.find(role => role.id === id || role.icon === id)?.name
      || Object.entries(rolePresentation).find(([key]) => id && normalized(key) === normalized(id))?.[1].name;
    return known ?? '该角色';
  };
  const actor = action.cardRecipientId ? name(action.cardRecipientId) : english ? 'the player' : '该玩家';
  const targets = info.playerIds.map(name).join('、');
  const target = info.playerIds[0] ? name(info.playerIds[0]) : '该玩家';
  const roles = info.roleIds?.map(role) ?? [];
  const count = typeof info.value === 'number' ? String(info.value) : '';
  const yes = typeof info.value === 'boolean' ? info.value : undefined;
  const message = action.content?.type === 'information' ? action.content.message : undefined;
  // Private reference fields are read only for a storyteller rendering.
  const details = viewer === 'storyteller' ? record(action.cardReference) : {};
  const reference = record(details.reference ?? details.truth ?? details);
  const self = snapshot?.seats.find(seat => seat.id === snapshot.selfSeatId);
  const ownDemonRecognition = info.recognition && (info.recognition.audience === 'demon' || info.recognition.audience === undefined && [snapshot?.selfSeatId, self && String(self.number)].includes(info.recognition.demonId));
  const prefix = live && !shown ? '请' : '已';
  if (english) {
    const report = (text: string) => viewer === 'storyteller'
      ? (live && !shown ? 'Tell ' : 'Told ') + actor + ': ' + text : text;
    if (info.recognition?.demonOnly) return report('The Demon is shown below.');
    if (info.messageType === 'teamRecognition' && normalized(info.sourceRoleId) === 'legion' && info.playerIds.length) return report('Other Legion players in your group');
    if (info.messageType === 'roleInPlay' && normalized(info.sourceRoleId) === 'alchemist') {
      return report(info.roleId && isFormulaOnly(info.roleId) ? 'Your formula (no ability)' : 'You have the following ability');
    }
    if (info.messageType === 'abilityState' && normalized(info.sourceRoleId) === 'wraith') return report(info.text);
    if (message && message.type === info.messageType) {
      const captions: Partial<Record<typeof info.messageType, string>> = {
        tableNotice: 'Message', secretPhrase: 'Secret phrase', secretWord: 'Secret word', langzhongWord: 'Word',
        fishermanAdvice: 'Advice', savantStatements: 'Statements',
      };
      const caption = captions[message.type];
      if (caption) return report(caption);
      return report(renderInformation(message, seat => name(String(seat))));
    }
    const people = info.playerIds.map(name);
    switch (info.messageType) {
      case 'demonAmongTwo': return yes === undefined ? undefined : report(yes
        ? 'At least one of ' + people.join(' and ') + ' is a Demon.'
        : 'Neither ' + people.join(' nor ') + ' is a Demon.');
      case 'twoPlayersOneRole': return report('One of ' + people.join(' and ') + ' is the ' + label(role(info.roleId)) + '.');
      case 'evilNeighborPairs': return report('Pairs of evil neighbours: ' + count);
      case 'evilNeighborCount': return report('Evil living neighbours: ' + count);
      case 'playerRole': return people[0] && info.roleId ? report(people[0] + ' is the ' + label(role(info.roleId)) + '.') : undefined;
      case 'executedRole': return report('Executed character: ' + label(role(info.roleId)));
      case 'noExecutionToday': return report('Nobody died by execution today.');
      case 'noOutsiders': return report('There are no Outsiders in play.');
      case 'identity': return report('Your character is the ' + label(role(info.roleId)) + ' (' + (info.alignment === 'evil' ? 'evil' : 'good') + ').');
      default: return report('Information received');
    }
  }
  if (info.recognition?.demonOnly) return viewer === 'storyteller'
    ? (live ? prefix + '向' + actor + '展示恶魔：' : '已向' + actor + '发送恶魔信息：') : '你得知的恶魔是：';
  if (isAmnesiacKind(info.messageType)) return receiptPrompt(message, viewer, actor, prefix);
  const told = (statement: string) => viewer === 'storyteller' ? `${prefix}告知${actor}：${statement}。` : `你得知${statement}：`;
  switch (info.messageType) {
    case 'secretWord': return viewer === 'storyteller' ? (live ? `${prefix}告知${actor}秘密词：` : `已向${actor}发送秘密词：`) : '你的秘密词是：';
    case 'langzhongWord': return viewer === 'storyteller' ? `${prefix}告知${actor}的词语` : '你得知的词语';
    case 'secretPhrase': return viewer === 'storyteller' ? (live ? `${prefix}告知${actor}秘密短语：` : `已向${actor}发送秘密短语：`) : '你的秘密短语是：';
    case 'bountyHunterPlayer': return viewer === 'storyteller' ? `${prefix}告知${actor}以下玩家是邪恶的：` : '你得知以下玩家是邪恶的：';
    case 'villageIdiotAlignment': return viewer === 'storyteller' ? `${prefix}告知${actor}以下玩家的阵营：` : '你得知该玩家的阵营：';
    case 'twoPlayersOneRole': return viewer === 'storyteller' ? `${prefix}告知${actor}：${targets}中有一人是${role(info.roleId)}。` : `你得知以下两名玩家中有一人是${role(info.roleId)}：`;
    case 'evilNeighborPairs': return viewer === 'storyteller' ? `${prefix}告知${actor}：相邻邪恶玩家有 ${count} 对。` : `你得知相邻邪恶玩家的对数为 ${count}：`;
    case 'evilNeighborCount': return viewer === 'storyteller' ? `${prefix}告知${actor}：邻座中邪恶玩家的数量为 ${count}。` : `你今晚得知了你的邻座中邪恶玩家的数量为 ${count}：`;
    case 'demonAmongTwo': return yes === undefined ? undefined : told(`${targets}中${yes ? '有' : '没有'}恶魔`);
    case 'nightWake': return viewer === 'storyteller' ? `${actor}看到${target}醒来。` : `你看到${target}醒来。`;
    case 'permanentCaretaker': return viewer === 'storyteller'
      ? `${prefix}告知${actor}已接手小怪宝，将一直照看到游戏结束。` : info.text;
    case 'executedRole': return told(`今天被处决的${target}是${role(info.roleId)}`);
    case 'playerRole': return normalized(info.sourceRoleId) === 'eviltwin'
      ? viewer === 'storyteller' ? `${prefix}告知${actor}：对立双子${target}是${role(info.roleId)}。` : `你得知对立双子${target}是${role(info.roleId)}：`
      : told(`${target}是${role(info.roleId)}`);
    case 'demonMinionDistance': return told(`恶魔与最近爪牙的距离为 ${count}`);
    case 'dreamerRoles': return viewer === 'storyteller' ? `${prefix}告知${actor}：${target}是${roles.join('或')}。` : `你得知${target}是以下两个角色之一：`;
    case 'abilityMalfunctionCount': {
      const refCount = reference.type === 'abilityMalfunctionCount' && typeof reference.count === 'number' ? reference.count : undefined;
      return viewer === 'storyteller'
        ? refCount !== undefined ? `${prefix}告知${actor}异常人数为 ${count}（核定 ${refCount}）。` : `${prefix}告知${actor}异常人数为 ${count}。`
        : `你得知今天因其他角色能力而产生异常的玩家有 ${count} 名：`;
    }
    case 'demonVoted': return yes === undefined ? undefined : viewer === 'storyteller' ? `${prefix}告知${actor}：今天${yes ? '有' : '没有'}恶魔投票。` : `你得知今天${yes ? '有' : '没有'}恶魔投票：`;
    case 'minionNominated': return yes === undefined ? undefined : viewer === 'storyteller' ? `${prefix}告知${actor}：今天${yes ? '有' : '没有'}爪牙发起提名。` : `你得知今天${yes ? '有' : '没有'}爪牙发起提名：`;
    case 'qintianjianDirection': return told(info.value === 'equal' ? '两侧邪恶玩家等距' : `最近的邪恶玩家在${info.value === 'clockwise' ? '顺时针' : '逆时针'}方向`);
    case 'yinyangshiRoles': return viewer === 'storyteller' ? `${prefix}告知${actor}四个角色为${roles.join('、')}。` : '以下四个角色中有两个在场';
    case 'gudiaoRole': return viewer === 'storyteller' ? `${prefix}告知${actor}蛊毒移至${role(info.roleId)}。` : '蛊毒移至以下角色';
    case 'tixingguanRole': return viewer === 'storyteller' ? `${prefix}向${actor}展示${role(info.roleId)}。` : '你首次提名的玩家的角色为';
    case 'yishiAnswer': return told(`声明时${role(info.roleId)}${yes ? '在场' : '不在场'}`);
    case 'heshangTriggered': case 'chongfeiException': return viewer === 'storyteller' ? `${prefix}将触发结果告知${actor}` : '你的能力已触发';
    case 'zhifuDeath': return yes === undefined ? undefined : `${viewer === 'storyteller' ? prefix + '告知' + actor : '你得知'}今天白天及今晚${yes ? '有' : '没有'}外来者、爪牙或恶魔死亡。`;
    case 'yinlurenHit': return yes === undefined ? undefined : `${viewer === 'storyteller' ? prefix + '告知' + actor : '你得知'}今晚${yes ? '有' : '没有'}邪恶玩家的能力选择或影响所查玩家。`;
    case 'fangshiRoles': return viewer === 'storyteller' ? `${prefix}告知${actor}在场的角色为${roles.join('、')}。` : '你获知的在场角色为';
    case 'deadEvilCount': return viewer === 'storyteller' ? `${prefix}告知${actor}：已死亡玩家中有 ${count} 名邪恶玩家。` : `你得知已死亡玩家中的邪恶数量为 ${count}：`;
    case 'savantStatements': return viewer === 'storyteller' ? `${prefix}告知${actor}以下两条信息：` : '你得知了以下两条信息：';
    case 'sameAlignment': return yes === undefined ? undefined : told(`${targets}的阵营${yes ? '相同' : '不同'}`);
    case 'artistAnswer': {
      const answer = message?.type === 'artistAnswer' ? message.answer : yes === undefined ? 'unknown' : yes ? 'yes' : 'no';
      const answers = { yes: '是', no: '否', unknown: '我不知道' };
      if (message?.type === 'artistAnswer') {
        return viewer === 'storyteller' ? `艺术家提问「${message.question}」，${prefix}告知：` : `你的问题「${message.question}」得到的回答是：`;
      }
      if (viewer !== 'storyteller') return '你得到的回答是：';
      return `${prefix}向${actor}回答：${answers[answer]}。`;
    }
    case 'jugglerCount': return viewer === 'storyteller' ? `${prefix}告知${actor}：昨天共猜对 ${count} 组。` : `你得知昨天猜测正确的数量为 ${count}：`;
    case 'demonKillerAmongTwo':
      if (message?.type === 'demonKillerAmongTwo' && message.trigger === 'selection') {
        return viewer === 'storyteller' ? told(`选中贤者的恶魔在${targets}之中`) : '你得知选中你的恶魔在以下两名玩家之中：';
      }
      return viewer === 'storyteller' ? `${prefix}告知${actor}：杀死贤者的恶魔在${targets}之中。` : '你得知杀死你的恶魔在以下两名玩家之中：';
    case 'balloonistPlayer': return viewer === 'storyteller' ? `${prefix}告知${actor}：${target}。` : '你今晚得知的玩家是：';
    case 'wokeCount': return viewer === 'storyteller' ? `${prefix}告知${actor}：所选两人中有 ${count} 人因自身能力醒来。` : `你得知${targets || '所选两名玩家'}中因自身能力醒来的人数为 ${count}：`;
    case 'noblePlayers': return told('以下三名玩家中恰有一名邪恶玩家');
    case 'stewardPlayer': return told('以下玩家是善良玩家');
    case 'bingbiPlayer': return told('本次得知的玩家');
    case 'dianxiaoerGuests': return told('以下两名熟客中有一人醉酒');
    case 'knightPlayers': return told('以下两名玩家都不是恶魔');
    case 'shugenjaDirection': return told(`最近的邪恶玩家在${info.value === 'clockwise' ? '顺时针' : info.value === 'counterclockwise' ? '逆时针' : '该'}方向`);
    case 'generalAdvantage': return info.value === 'good' || info.value === 'evil' || info.value === 'neither' ? told(info.value === 'good' ? '善良方占优' : info.value === 'evil' ? '邪恶方占优' : '双方均不占优') : undefined;
    case 'highPriestessPlayer': return viewer === 'storyteller' ? `${prefix}建议${actor}与以下玩家交谈：` : '今天应当与以下玩家交谈：';
    case 'kingRole': return told(`${role(info.roleId)}仍在场并存活`);
    case 'choirboyDemon': return told('以下玩家是杀死国王的恶魔');
    case 'fishermanAdvice': return viewer === 'storyteller' ? (live ? `${prefix}告知${actor}行动建议：` : `已向${actor}发送行动建议：`) : '你获得的行动建议是：';
    case 'identity': return viewer === 'storyteller' ? `${prefix}告知${actor}角色为${role(info.roleId)}（${info.alignment === 'evil' ? '邪恶' : '善良'}阵营）。` : `你现在的角色是${role(info.roleId)}（${info.alignment === 'evil' ? '邪恶' : '善良'}阵营）：`;
    case 'alignment': return info.alignment ? viewer === 'storyteller' ? `${prefix}告知${actor}阵营变更为${info.alignment === 'evil' ? '邪恶' : '善良'}阵营。` : '你的阵营变更为：' : undefined;
    case 'roleInPlay':
      if (message?.type === 'roleInPlay' && message.selected) return viewer === 'storyteller' ? `${prefix}告知${actor}被${role(info.roleId)}选中。` : info.text;
      if (normalized(info.sourceRoleId) !== 'alchemist') {
        return viewer === 'storyteller' ? `${prefix}告知${actor}以下角色在场：` : '你得知以下角色在场：';
      }
      if (info.roleId && isFormulaOnly(info.roleId)) {
        return viewer === 'storyteller' ? `${prefix}向${actor}展示以下炼金配方：` : '你的炼金配方是以下角色：';
      }
      return viewer === 'storyteller' ? `${prefix}告知${actor}获得了以下角色的能力：` : '你获得了以下角色的能力：';
    case 'preacherChosen': return viewer === 'storyteller'
      ? `${prefix}告知${actor}被传教士选中并失去了能力。`
      : '你被传教士选中，失去了能力。';
    case 'abilityState':
      if (message?.type === 'abilityState' && !message.permanent && normalized(info.sourceRoleId) === 'wraith') {
        const rule = wraithState(message.active);
        return viewer === 'storyteller' ? `${prefix}私下告知${actor}${rule}。` : `你${rule}。`;
      }
      return viewer === 'storyteller' && message?.type === 'abilityState'
      ? `${prefix}告知${actor}能力已${message.permanent ? '永久失效' : message.active ? '恢复' : '失效'}。`
      : info.text;
    case 'abilityChoice': return `${viewer === 'storyteller' ? `${prefix}告知${actor}，` : '你得知'}${role(message?.type === 'abilityChoice' ? message.role : undefined)}选择了以下玩家：`;
    case 'alignmentPlayers': return viewer === 'storyteller'
      ? `${prefix}向${actor}展示以下${info.alignment === 'good' ? '善良' : '邪恶'}玩家：`
      : `你得知以下玩家是${info.alignment === 'good' ? '善良' : '邪恶'}的：`;
    case 'abilityGrant': return `${viewer === 'storyteller' ? `${prefix}告知${actor}` : '你'}${info.grantDirection === 'given' ? '授予' : '获得'}了以下角色的能力：`;
    case 'teamRecognition': case 'evilRecognition':
      if (info.messageType === 'teamRecognition' && normalized(info.sourceRoleId) === 'legion' && info.playerIds.length) {
        return viewer === 'storyteller' ? `${prefix}向${actor}展示同组军团玩家：` : '与你同组的军团玩家是：';
      }
      return viewer === 'storyteller' ? (live ? `${prefix}告知${actor}邪恶阵营互认信息：` : `已向${actor}发送邪恶阵营互认信息：`) : ownDemonRecognition ? '你得知了你的爪牙：' : '你得知了恶魔与其他爪牙：';
    // A bluff receipt does not expose whether its authorized roles were actually in play.
    case 'demonBluffs': return viewer === 'storyteller' ? (live ? `${prefix}告知${actor}伪装角色：` : `已向${actor}发送伪装角色：`) : '你得知了以下伪装角色：';
    case 'lunaticChoice': return viewer === 'storyteller' ? (live ? `${prefix}告知${actor}疯子的身份与选择：` : `已向${actor}告知疯子的身份与选择：`) : roles.length ? '你得知疯子的身份与今晚选择的角色：' : info.playerIds.length > 1 ? '你得知疯子的身份与今晚选择的目标：' : '你得知了疯子的身份：';
    case 'madness': return viewer === 'storyteller' ? (live ? `${prefix}告知${actor}疯狂要求：` : `已向${actor}发送疯狂要求：`) : '明天你须疯狂地证明自己是以下角色，否则可能被处决：';
    case 'madnessAlignment': return viewer === 'storyteller'
      ? `${prefix}告知${actor}：明天需要尽力证明${target}是邪恶的，否则两名玩家有可能死亡。`
      : `你明天需要尽力证明${target}是邪恶的，否则你们有可能死亡`;
    case 'tableNotice': return viewer === 'storyteller' ? (live ? `${prefix}告知${actor}：` : `已向${actor}发送以下信息：`) : '你收到的提示：';
    case 'nightwatchmanKnown': return told('以下玩家是守夜人');
    case 'kingKnown': return told('以下玩家是国王');
    case 'noTownsfolk': return viewer === 'storyteller' ? `${prefix}告知${actor}：没有可告知的镇民。` : '你得知场上没有可告知的镇民。';
    case 'noOutsiders': return viewer === 'storyteller' ? `${prefix}告知${actor}：场上没有外来者。` : '你得知场上没有外来者。';
    case 'noMinions': return viewer === 'storyteller' ? `${prefix}告知${actor}：场上没有爪牙。` : '你得知场上没有爪牙。';
    case 'noExecutionToday': return viewer === 'storyteller' ? `${prefix}告知${actor}：今天无人因处决死亡。` : '你得知今天无人因处决死亡。';
    case 'outsiderRoles': return viewer === 'storyteller' ? `${prefix}告知${actor}：在场外来者角色为${roles.join('、') || '无'}。` : roles.length ? '你得知在场的外来者角色有：' : '你得知场上没有外来者。';
    // 解谜大师的结果由私访卡展示，普通回执沿用通用标题。
    case 'puzzlemasterDemon': return undefined;
    default:
      info.messageType satisfies never;
      return undefined;
  }
}
