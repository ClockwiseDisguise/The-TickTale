import type { GameInformation } from '@ticktale/core';
import { ALCHEMIST_GUESS_ROLES } from '../interactions/alchemist/ability-policy.js';
import { characterName } from '../define-character.js';

type Clue = Extract<GameInformation, { type: 'amnesiacClue' }>;

// 说书人可能将角色名作为自由文本的前缀。特定任务需要原样使用的暗号不在此改写。
function neutralText(text: string, role: string): string {
  const name = characterName(role);
  const line = name ? text.replaceAll(name, '该角色') : text;
  return line.replace(/\b[a-z][a-z0-9_-]*\b/gi, word => word.toLowerCase() === role ? '该角色' : word);
}

// 只投递可见的值。消息的种类、字段名和原问题本身都可能直接说出能力。
export function anonymousClue(message: GameInformation, role: string, owner: boolean): GameInformation {
  const clue = (fields: Omit<Clue, 'type'>): Clue => ({ type: 'amnesiacClue', ...fields });
  if (message.type === 'roleInPlay' && role === 'alchemist')
    return clue(ALCHEMIST_GUESS_ROLES.includes(message.role) ? { afterExecution: true } : {});
  if (message.type === 'roleInPlay' && message.role === role) {
    if (!owner && role === 'damsel') return clue({ invitation: 'publicInvitation' });
    if (!owner && role === 'shusheng') return clue({ invitation: 'privateInvitation' });
    return clue({});
  }
  // A change of identity or a gift belongs to the recipient. Preserve their new ability.
  if (!owner && message.type === 'abilityGrant') return message;
  if (message.type === 'madness') return clue({ lines: [
    '请疯狂地证明自己是' + (characterName(message.role) ?? message.role) + '，直到第' + message.untilDawn + '天黎明，否则你可能被处决。',
  ] });
  if (message.type === 'madnessAlignment') return clue({ lines: [
    '请疯狂地证明' + message.player.seat + '号属于' + (message.alignment === 'good' ? '善良' : '邪恶') + '阵营，否则你可能死亡。',
  ] });
  if (message.type === 'preacherChosen') return clue({ lines: ['你暂时失去了能力。'] });
  if ('count' in message) return clue({ value: message.count });
  if ('yes' in message) return clue({ value: message.yes });
  switch (message.type) {
    case 'identity': case 'alignment': case 'abilityState': case 'nightWake':
    case 'amnesiacClue': case 'amnesiacFeedback': return message;
    case 'artistAnswer': return clue({ value: message.answer === 'unknown' ? '我不知道' : message.answer === 'yes' });
    case 'savantStatements': return clue({ lines: message.statements.map(line => neutralText(line, role)) });
    case 'fishermanAdvice': return clue({ lines: [neutralText(message.advice, role)] });
    case 'generalAdvantage': return clue({ value: { good: '善良', evil: '邪恶', neither: '平衡' }[message.advantage] });
    case 'shugenjaDirection': case 'qintianjianDirection':
      return clue({ value: { clockwise: '顺时针', counterclockwise: '逆时针', equal: '相等' }[message.direction] });
    case 'villageIdiotAlignment': case 'alignmentPlayers':
      return clue({ targets: 'player' in message ? [message.player] : message.players, value: message.alignment === 'good' ? '善良' : '邪恶' });
    case 'chongfeiException': return clue({ value: { death: '死亡', poisoned: '中毒', drunk: '醉酒' }[message.effect] });
    case 'secretWord': case 'langzhongWord': return clue({ value: message.word });
    case 'secretPhrase': return clue({ value: message.phrase });
    case 'dreamerRoles': return clue({ targets: [message.player], results: [message.goodRole, message.evilRole] });
    case 'twoPlayersOneRole': return clue({ targets: message.players, results: [message.role] });
    case 'playerRole': case 'executedRole': return clue({ targets: [message.player], results: [message.role] });
    case 'abilityChoice': return clue({ targets: message.players });
    case 'abilityGrant': case 'permanentCaretaker': case 'heshangTriggered': return clue({});
    case 'noTownsfolk': case 'noOutsiders': case 'noMinions': case 'noExecutionToday': return clue({ value: 0 });
    case 'lunaticChoice': return clue({ targets: [message.player, ...message.targets], results: message.roles });
    case 'evilRecognition': return clue({ targets: [message.demon, ...message.minions] });
    case 'teamRecognition': return clue({ targets: [...message.demons, ...message.minions] });
    case 'demonBluffs': return clue({ results: message.bluffs });
    default:
      if ('player' in message) return clue({ targets: [message.player] });
      if ('players' in message) return clue({ targets: message.players });
      if ('roles' in message) return clue({ results: message.roles });
      if ('role' in message) return clue({ results: [message.role] });
      return clue({});
  }
}

export function anonymousOption(role: string, id: string, label: string) {
  if (role === 'dagengren') return id;
  if (role === 'niangjiushi' || role === 'psychopath' || role === 'alhadikhia' || role === 'mengpo') return label;
  if (role === 'gudiao') return id === 'keep' ? '顺时针' : '逆时针';
  if (role === 'geling') return id === 'attend' ? '参加' : '不参加';
  if (role === 'lilmonsta') return id === 'yes' ? '是' : '否';
  return ['是', '否'].includes(label) ? label : undefined;
}

export function renderClue(message: Clue, name: (seat: number) => string, roleName: (id: string) => string): string {
  if (message.invitation) return '你可以在白天' + (message.invitation === 'publicInvitation' ? '公开' : '私下') + '选择一名玩家。';
  if (message.afterExecution) return '你可以在处决后选择一名存活玩家。';
  const { targets, results, value, lines } = message;
  const parts = [
    targets?.map(player => name(player.seat)).join('、'),
    results?.map(roleName).join('、'),
    ...(lines ?? []).map(line => '「' + line + '」'),
  ].filter(Boolean);
  if (typeof value === 'boolean') return '你得到的回答是「' + (value ? '是' : '否') + '」。';
  if (typeof value === 'number') return '你得到的数字是「' + value + '」。';
  if (value) parts.push('「' + value + '」');
  return parts.length ? '你得知了' + parts.join('，') + '。' : '你收到了一条提示。';
}

// 保留其他玩家参与所需的公开操作，其他公告一律使用中性兜底。
export function anonymousAnnouncement(text: string, role: string): string {
  switch (role) {
    case 'alhadikhia': return text.replace(/^.*?选择了/u, '选中了');
    case 'riot': return text.replace(/^暴乱开始。/u, '');
    case 'boomdandy': return '所有玩家可指向一名存活玩家，截止前可改指。';
    case 'banshee': return text.replace('的报丧女妖能力', '的能力');
    case 'geling': return text.replace('的演出观众', '选择的玩家');
    default: return '一项能力已发动。';
  }
}
