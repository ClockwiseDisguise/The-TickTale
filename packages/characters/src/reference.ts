import { tableInformation } from './table/text.js';
import { publicRoleDescription } from '@ticktale/content/roles';
import { tableRole, type GameInformation } from '@ticktale/core';
import { alchemistHasNoBorrowedAbility } from './interactions/alchemist/ability-policy.js';
import { isAmnesiacInformation, renderAmnesiacInformation } from './amnesiac/feedback.js';

export { amnesiacFeedback, guessFeedbackType, isAmnesiacInformation, isAmnesiacKind, isGuessFeedback } from './amnesiac/feedback.js';
export { anonymousClaimText, isMaskedForm, privateForms, publicForms } from './amnesiac/forms.js';
export { usableAbilities as storytellerAbilityNotes } from './atheist/abilities.js';
export { ALCHEMIST_GUESS_ROLES } from './interactions/alchemist/ability-policy.js';
export { currentCannibalVoteGrant } from './interactions/cannibal/butler-policy.js';

const roleName = (id: string) => publicRoleDescription(id)?.name ?? tableRole(id)?.name ?? id;
const faction = (value: 'good' | 'evil') => value === 'good' ? '善良' : '邪恶';
const defaultName = (seat: number) => `${seat}号`;

/** An Alchemist learns the formula even when the jinx grants no Minion ability. */
export function isFormulaOnly(role: string): boolean {
  return alchemistHasNoBorrowedAbility(role.toLowerCase());
}

export function alchemistReceipt(role: string, subject = '你'): string {
  const name = publicRoleDescription(role)?.name ?? '该角色';
  return isFormulaOnly(role)
    ? `${subject}的配方是${name}，没有${name}的能力`
    : `${subject}获得了${name}的能力`;
}

/** 只使用送达信息中的座号和调用方提供的可见姓名。 */
export function informationPlayerNames(players: readonly { seat: number }[], name: (seat: number) => string): string[] {
  return players.map(player => name(player.seat));
}

export function unhandledInformation(_message: never): never {
  throw new Error('未覆盖的角色信息类型');
}

/** The receipt records what was delivered, independently of any mechanism reference or current role. */
export function renderInformation(message: GameInformation, name = defaultName): string {
  const table = tableInformation(message, name);
  if (table) return table;
  if (isAmnesiacInformation(message)) return renderAmnesiacInformation(message, name, roleName);
  switch (message.type) {
    case 'tableNotice': return message.text;
    case 'nightWake': return `你看到${name(message.seat)}醒来。`;
    case 'abilityState': return message.permanent ? '你没有能力。此后即使换角也不会恢复。' : message.active ? '你的能力现已恢复。' : '你的能力现已失效。';
    case 'abilityChoice': return `你得知${roleName(message.role)}选择了${informationPlayerNames(message.players, name).join('、')}。`;
    case 'alignment': return `你的阵营变为${faction(message.alignment)}。`;
    case 'permanentCaretaker': return '你已接手小怪宝，将一直照看到游戏结束。';
    case 'preacherChosen': return '你被传教士选中，失去了能力。';
    case 'secretWord': return `你的秘密词是「${message.word}」。`;
    case 'langzhongWord': return `你得知的词语是「${message.word}」。`;
    case 'secretPhrase': return `你的秘密短语是「${message.phrase}」。`;
    case 'puzzlemasterDemon': return `${name(message.player.seat)}是恶魔。`;
    case 'bountyHunterPlayer': return `${name(message.player.seat)}是邪恶玩家。`;
    case 'villageIdiotAlignment': return `${name(message.player.seat)}属于${faction(message.alignment)}阵营。`;
    case 'madnessAlignment': return `你需疯狂地证明${name(message.player.seat)}属于${faction(message.alignment)}阵营，直到该能力来源再次行动。`;
    case 'kingRole': return `你得知仍存活的角色：${roleName(message.role)}。`;
    case 'kingKnown': return `${name(message.player.seat)}是国王。`;
    case 'choirboyDemon': return `${name(message.player.seat)}是杀死国王的恶魔。`;
    case 'noblePlayers': return `${informationPlayerNames(message.players, name).join('、')}中恰有一名邪恶玩家。`;
    case 'stewardPlayer': return `${name(message.player.seat)}是善良玩家。`;
    case 'knightPlayers': return `${informationPlayerNames(message.players, name).join('与')}都不是恶魔。`;
    case 'shugenjaDirection': return `距离你最近的邪恶玩家在${message.direction === 'clockwise' ? '顺时针' : '逆时针'}方向。`;
    case 'generalAdvantage': return `说书人认为${message.advantage === 'neither' ? '双方均势' : message.advantage === 'good' ? '善良阵营领先' : '邪恶阵营领先'}。`;
    case 'highPriestessPlayer': return `说书人建议你与${name(message.player.seat)}交谈。`;
    case 'nightwatchmanKnown': return `${name(message.player.seat)}是守夜人。`;
    case 'fishermanAdvice': return `给你的建议：${message.advice}`;
    case 'balloonistPlayer': return `你得知的玩家是${name(message.player.seat)}。`;
    case 'dreamerRoles': return `${name(message.player.seat)}是${roleName(message.goodRole)}或${roleName(message.evilRole)}。`;
    case 'abilityMalfunctionCount': return `自上个黎明到现在，有 ${message.count} 名玩家的能力因其他角色而未正常生效。`;
    case 'demonVoted': return `今天白天${message.yes ? '有' : '没有'}恶魔投过票。`;
    case 'minionNominated': return `今天白天${message.yes ? '有' : '没有'}爪牙发起过提名。`;
    case 'yinlurenHit': return `所查验的玩家中${message.yes ? '有人' : '无人'}被邪恶玩家选中或受到其能力影响。`;
    case 'fangshiRoles': return `方士获知的在场角色为${message.roles.map(roleName).join('、')}。`;
    case 'heshangTriggered': return '你的和尚能力刚刚触发。';
    case 'chongfeiException': return `说书人为你破例，阻止了本次${{ death: '死亡', poisoned: '中毒', drunk: '醉酒' }[message.effect]}。`;
    case 'gudiaoRole': return `本次蛊毒标记移至${roleName(message.role)}。`;
    case 'tixingguanRole': return `你首次提名的玩家是${roleName(message.role)}。`;
    case 'qintianjianDirection': return message.direction === 'equal' ? '两个方向最近的邪恶玩家与你等距。'
      : `最近的邪恶玩家在${message.direction === 'clockwise' ? '顺时针' : '逆时针'}方向。`;
    case 'yinyangshiRoles': return `以下四个角色中有两个在场：${message.roles.map(roleName).join('、')}。`;
    case 'yishiAnswer': return `你声明时，${roleName(message.role)}${message.yes ? '在场' : '不在场'}。`;
    case 'zhifuDeath': return `今天白天及今晚${message.yes ? '有' : '没有'}外来者、爪牙或恶魔死亡。`;
    case 'bingbiPlayer': return `秉笔得知的玩家是${name(message.player.seat)}。`;
    case 'dianxiaoerGuests': return `两位熟客是${informationPlayerNames(message.players, name).join('、')}，其中一人醉酒。`;
    case 'sameAlignment': return `${informationPlayerNames(message.players, name).join('与')}${message.yes ? '属于同一阵营' : '属于不同阵营'}。`;
    case 'artistAnswer': return `问题「${message.question}」的答案：${{ yes: '是', no: '否', unknown: '我不知道' }[message.answer]}。`;
    case 'savantStatements': return `第一条：${message.statements[0]}；第二条：${message.statements[1]}。`;
    case 'jugglerCount': return `你的公开猜测中有 ${message.count} 次正确。`;
    case 'demonKillerAmongTwo': return `${informationPlayerNames(message.players, name).join('与')}中有一人是${message.trigger === 'selection' ? '选中' : '杀死'}你的恶魔。`;
    case 'madness': return `洗脑师要求你疯狂地证明自己是${roleName(message.role)}，直到第 ${message.untilDawn} 天黎明；否则你可能被处决。`;
    case 'identity': return `你的角色是${roleName(message.role)}，阵营为${faction(message.alignment)}。`;
    case 'wokeCount': return `你选择的玩家中有 ${message.count} 人在当晚因自身能力被唤醒。`;
    case 'outsiderRoles': return `在场外来者角色：${message.roles.map(roleName).join('、') || '无'}。`;
    case 'lunaticChoice': if(message.roles?.length) return name(message.player.seat)+'是疯子，本次选择角色：'+message.roles.map(roleName).join('、')+'。'; return `${name(message.player.seat)}是疯子${message.targets.length ? `，本次选择：${informationPlayerNames(message.targets, name).join('、')}` : ''}。`;
    case 'evilNeighborPairs': return `相邻邪恶玩家有 ${message.count} 对。`;
    case 'evilNeighborCount': return `相邻存活玩家中有 ${message.count} 名邪恶玩家。`;
    case 'demonMinionDistance': return `恶魔与最近的爪牙距离为 ${message.count}。`;
    case 'deadEvilCount': return `死亡玩家中有 ${message.count} 名邪恶玩家。`;
    case 'twoPlayersOneRole': return `${informationPlayerNames(message.players, name).join('与')}中有一人是${roleName(message.role)}。`;
    case 'demonAmongTwo': return `${informationPlayerNames(message.players, name).join('与')}中${message.yes ? '有' : '没有'}恶魔。`;
    case 'playerRole': return `${name(message.player.seat)}的角色是${roleName(message.role)}。`;
    case 'executedRole': return `今天死于处决的${name(message.player.seat)}是${roleName(message.role)}。`;
    case 'noTownsfolk': return '没有可告知的镇民。';
    case 'noOutsiders': return '没有外来者在场。';
    case 'noMinions': return '没有可告知的爪牙。';
    case 'noExecutionToday': return '今天没有玩家死于处决。';
    case 'roleInPlay': return message.selected ? `${roleName(message.role)}选中了你。` : `${roleName(message.role)}在场。`;
    case 'abilityGrant': return `你${message.direction === 'given' ? '授予' : '获得'}了${roleName(message.role)}的能力。`;
    case 'teamRecognition': return `恶魔候选：${informationPlayerNames(message.demons, name).join('、') || '无'}；爪牙候选：${message.minions.map(player=>name(player.seat) + (message.audience === 'demon' && message.marionetteSeats?.includes(player.seat) ? '（提线木偶）' : '')).join('、') || '无'}。`;
    case 'alignmentPlayers': return `${message.alignment === 'good' ? '善良' : '邪恶'}玩家：${informationPlayerNames(message.players, name).join('、') || '无'}。`;
    case 'evilRecognition': return `恶魔：${name(message.demon.seat)}；爪牙：${informationPlayerNames(message.minions, name).join('、') || '无'}。`;
    case 'demonBluffs': return `恶魔伪装：${message.bluffs.map(roleName).join('、') || '无'}。`;
    default: return unhandledInformation(message);
  }
}
