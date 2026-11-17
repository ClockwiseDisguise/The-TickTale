import { JOURNAL_CATEGORIES, type GameInformation, type JournalCategory, type JournalEntry, type JournalEvent } from '@ticktale/core';
import { ROLES } from '../../../shared/roles/catalog';
import type { NightInformation } from '../night/types';

export { JOURNAL_CATEGORIES };
export const JOURNAL_CATEGORY_NAMES: Record<JournalCategory, string> = {
  process: '对局进程', publicAction: '公开行动', ability: '角色行动', state: '状态变化', ruling: '说书裁定',
};
export const JOURNAL_EVENT_NAMES: Record<JournalEvent['type'], string> = {
  'declaration.resolved': '声明结果', 'grimoire.display': '魔典展示',
  'game.started': '开局', 'game.ended': '结束', 'phase.changed': '阶段变化',
  'public.claim': '公开声明', 'nomination.made': '提名', 'vote.cast': '投票', 'vote.settled': '计票', 'execution.resolved': '处决',
  'choice.made': '玩家选择', 'choice.passed': '放弃选择', 'information.received': '信息送达',
  'action.started': '行动开始', 'action.resolved': '行动结果', 'death.resolved': '死亡结算',
  'life.changed': '生死变化', 'life.announced': '生死公告', 'effect.changed': '效果变化', 'status.changed': '状态变化',
  'privateState.changed': '角色状态', 'identity.changed': '角色变化', 'ruling.made': '说书裁定',
  'registration.resolved': '身份判定', 'setup.applied': '设置调整', 'rule.applied': '规则生效',
};
const abilityNames: Record<string, string> = {
  information: '获取信息', divination: '占卜', executionInformation: '获知处决角色', protection: '保护',
  deathInformation: '死亡后获取信息', setup: '开局设置', identityEffect: '认知身份效果', master: '选择主人',
  voteSettlement: '投票结算', winCondition: '胜负判定', poison: '投毒', recognition: '邪恶互认', kill: '夜间击杀',
  succession: '恶魔传位', settlePoison: '结算旧中毒', redirect: '转移死亡', shot: '猎手射击', nomination: '提名触发',
  grimoire: '查看魔典', takeover: '接任恶魔', decision: '说书决策', passive: '被动能力',
};
const ruleNames: Record<string, string> = {
  redHerring: '设置占卜干扰项', outsiderDelta: '调整外来者数量', disguise: '设置认知角色',
  nominationInvalidated: '提名作废', ballotAdjusted: '修正票重', abilityConsumed: '消耗本局能力', immediateExecution: '立即处决',
  redirect: '转移死亡', 'saint-executed': '圣徒死于处决', 'mayor-three-alive': '镇长三人存活胜利',
  confirm: '确认', choosePlayer: '选择玩家', chooseRole: '选择角色', chooseAlignment: '选择阵营', registerPlayer: '身份登记裁定', number: '数量裁定',
  pairInformation: '组合信息裁定', information: '信息裁定', recognition: '互认确认', bluffs: '恶魔伪装',
  freeform: '文字裁定', registration: '身份判定',
};
const outcomes = { effective: '生效', ineffective: '未生效', noChange: '无变化', passed: '放弃', scheduled: '已安排后续结算' };
const reasonNames: Record<string, string> = {
  impaired: '醉酒或中毒', simulated: '模拟能力', 'source-impaired': '来源玩家醉酒或中毒',
  notDemon: '目标未被视为恶魔', notTownsfolk: '提名者未被视为镇民',
  'all-demons-dead': '所有恶魔死亡', 'two-players-left': '只剩两名存活玩家',
};
const teamNames = { townsfolk: '镇民', outsider: '外来者', minion: '爪牙', demon: '恶魔', traveler: '旅行者', fabled: '传奇角色' };
const faction = (value: 'good' | 'evil') => value === 'good' ? '善良' : '邪恶';
const defaultName = (seat: number) => `${seat}号`;
const unreachable = (value: never): never => { throw new Error(`未覆盖的事件：${JSON.stringify(value)}`); };
type VoteCast = Extract<JournalEvent, { type: 'vote.cast' }>['casts'][number];
function renderVoteCasts(casts: readonly VoteCast[], nominee: number, name: (seat: number) => string): string {
  const label = (cast: VoteCast) => `${name(cast.voter)}${cast.deadVoteConsumed ? '（消耗亡者票）' : ''}`;
  const inFavor: string[] = [];
  const against: string[] = [];
  for (const cast of casts) (cast.inFavor ? inFavor : against).push(label(cast));
  const groups = [
    inFavor.length ? `举手赞成 ${inFavor.join('、')}` : '',
    against.length ? `未举手赞成 ${against.join('、')}` : '',
  ].filter(Boolean);
  return `处决${name(nominee)}：${groups.join('；') || '无人投票'}。`;
}
export function journalRoleId(id: string): string { return ROLES.find(role => role.id.toLowerCase() === id.replaceAll('-', '').toLowerCase())?.id ?? id; }
export function journalRoleName(id: string): string { return ROLES.find(role => role.id === journalRoleId(id))?.name ?? id; }
export function journalPhase(entry: JournalEntry): string { return `第 ${entry.phase === 'night' ? entry.day + 1 : Math.max(1, entry.day)} ${entry.phase === 'night' ? '夜' : '天'}`; }
export function journalAudience(entry: JournalEntry): string { return entry.audience.kind === 'public' ? '公开' : entry.audience.kind === 'truth' ? '机制真相' : `仅${entry.audience.seat}号`; }

/** The receipt records what was delivered, independently of any mechanism reference or current role. */
export function renderInformation(message: GameInformation, name = defaultName): string {
  switch (message.type) {
    case 'identity': return `你的角色是${journalRoleName(message.role)}，阵营为${faction(message.alignment)}。`;
    case 'evilNeighborPairs': return `相邻邪恶玩家有 ${message.count} 对。`;
    case 'evilNeighborCount': return `相邻存活玩家中有 ${message.count} 名邪恶玩家。`;
    case 'demonMinionDistance': return `恶魔与最近的爪牙距离为 ${message.count}。`;
    case 'deadEvilCount': return `死亡玩家中有 ${message.count} 名邪恶玩家。`;
    case 'twoPlayersOneRole': return `${message.players.map(p => name(p.seat)).join('与')}中有一人是${journalRoleName(message.role)}。`;
    case 'demonAmongTwo': return `${message.players.map(p => name(p.seat)).join('与')}中${message.yes ? '有' : '没有'}恶魔。`;
    case 'playerRole': return `${name(message.player.seat)}的角色是${journalRoleName(message.role)}。`;
    case 'executedRole': return `今天死于处决的${name(message.player.seat)}是${journalRoleName(message.role)}。`;
    case 'noTownsfolk': return '没有可告知的镇民。';
    case 'noOutsiders': return '没有外来者在场。';
    case 'noMinions': return '没有可告知的爪牙。';
    case 'noExecutionToday': return '今天没有玩家死于处决。';
    case 'evilRecognition': return `恶魔：${name(message.demon.seat)}；爪牙：${message.minions.map(p => name(p.seat)).join('、') || '无'}。`;
    case 'demonBluffs': return `恶魔伪装：${message.bluffs.map(journalRoleName).join('、') || '无'}。`;
    default: return unreachable(message);
  }
}
function statusText(status: { drunk: boolean; poisoned: boolean; alive?: boolean }): string {
  return [status.drunk ? '醉酒' : '清醒', status.poisoned ? '中毒' : '未中毒', ...(status.alive === undefined ? [] : [status.alive ? '存活' : '死亡'])].join('、');
}
function answerText(answer: Extract<JournalEvent, { type: 'ruling.made' }>['answer'], name: (seat: number) => string): string {
  if (answer === undefined) return '无附加答案';
  if (typeof answer === 'boolean') return answer ? '是' : '否';
  if (typeof answer === 'number' || typeof answer === 'string') return String(answer);
  if (Array.isArray(answer)) return answer.map(value => typeof value === 'number' ? name(value) : journalRoleName(value)).join('、') || '无';
  if ('type' in answer) return renderInformation(answer, name);
  return [answer.role ? journalRoleName(answer.role) : '', answer.team ? teamNames[answer.team] : '', answer.alignment ? faction(answer.alignment) : ''].filter(Boolean).join('、') || '未指定身份';
}

/** Returns text only; the snapshot continues to store the canonical entry itself. */
export function renderJournalEntry(entry: JournalEntry, name = defaultName): string {
  const event = entry.event;
  const actor = entry.actorSeat === undefined ? '' : `${name(entry.actorSeat)} · `;
  const ability = (event: { role: string; abilityKey: string }) => `${actor}${journalRoleName(event.role)} · ${abilityNames[event.abilityKey] ?? event.abilityKey}`;
  const target = (event: { targetSeat?: number }) => event.targetSeat === undefined ? '' : `；目标：${name(event.targetSeat)}`;
  const rule = (key: string) => ruleNames[key] ?? key;
  switch (event.type) {
    case 'declaration.resolved': return event.died ? `${name(event.target)}死亡。` : '没有发生任何事。';
    case 'grimoire.display': return { authorized: '魔典展示已获批准，等待主动查看。', opened: '已打开魔典。', collapsed: '已收起魔典，可在授权期间再次查看。', ended: '本次魔典展示已结束。' }[event.state];
    case 'game.started': return '对局开始。';
    case 'game.ended': return `${faction(event.winner)}阵营获胜：${reasonNames[event.reason] ?? ruleNames[event.reason] ?? event.reason}。`;
    case 'phase.changed': return event.stage === 'dawn' ? '天亮了，进入白天。' : event.stage === 'dusk' ? '夜幕降临。' : `进入${event.phase === 'night' ? '夜晚' : '白天'}。`;
    case 'public.claim': {
      const claim = event.claim;
      const text = claim.type === 'slayer' ? `使用猎手能力，目标为${name(claim.target)}` : claim.type === 'statement' ? claim.text : claim.type === 'custom' ? `${claim.tag}${claim.text === undefined ? '' : `：${claim.text}`}` : claim.guesses.map(g => `${name(g.target.seat)}是${journalRoleName(g.role)}`).join('；');
      return `${name(event.seat)}公开声明：${text}。`;
    }
    case 'nomination.made': return `${name(event.nominator)}提名${name(event.nominee)}。`;
    case 'vote.cast': return renderVoteCasts(event.casts, event.nominee, name);
    case 'vote.settled': return `${name(event.nominator)}提名${name(event.nominee)}：${event.votes}票，门槛 ${event.threshold} 票；${event.invalidated ? '本次提名作废' : event.tied ? '平票' : event.result === 'passed' ? '通过' : '未通过'}。`;
    case 'execution.resolved': return `${name(event.seat)}被处决，${event.died ? '死亡' : '未死亡'}。`;
    case 'choice.made': return `${name(event.chooserSeat)}（当时角色：${journalRoleName(event.displayRole)}）选择${'seats' in event.selection ? event.selection.seats.map(name).join('、') || '无玩家' : journalRoleName(event.selection.role)}。`;
    case 'choice.passed': return `${name(event.chooserSeat)}（当时角色：${journalRoleName(event.displayRole)}）放弃选择${event.choiceKind === 'player' ? '玩家' : '角色'}。`;
    case 'information.received': {
      const channel = event.channel === 'setup' ? '设置' : '能力';
      const role = event.displayRole ? journalRoleName(event.displayRole) : undefined;
      const context = event.actualMessage.type === 'identity' && role === journalRoleName(event.actualMessage.role)
        ? channel
        : `${role ? `当时角色：${role}` : '当时角色未知'}；${channel}`;
      return `${name(event.recipientSeat)}收到信息（${context}）：${renderInformation(event.actualMessage, name)}`;
    }
    case 'action.started': return `${ability(event)}开始（${event.mode === 'simulated' ? '模拟行动' : '实际行动'}${event.sourceRole ? `；来源角色：${journalRoleName(event.sourceRole)}` : ''}）${event.parentActionId ? `；父行动：${event.parentActionId}` : ''}。`;
    case 'action.resolved': return `${ability(event)}：${outcomes[event.outcome]}${target(event)}${event.reason === undefined ? '' : `；原因：${reasonNames[event.reason] ?? event.reason}`}${event.consideredSeats ? `；判定座位：${event.consideredSeats.map(name).join('、') || '无'}` : ''}${event.referenceMessage ? `；机制参考：${renderInformation(event.referenceMessage, name)}` : ''}${event.originActionId ? `；来源行动：${event.originActionId}` : ''}。`;
    case 'death.resolved': return `${name(event.seat)}死亡结算：${event.outcome === 'killed' ? '死亡' : event.outcome === 'prevented' ? '被阻止' : '无变化'}；来源：${event.sourceSeat === null ? '无来源玩家' : name(event.sourceSeat)}${event.tags.length ? `；标签：${event.tags.join('、')}` : ''}${event.preventedBy?.length ? `；保护：${event.preventedBy.map(p => `${name(p.seat)}的${journalRoleName(p.role)}`).join('、')}` : ''}${event.bypassedPreventions?.length ? `；穿透保护：${event.bypassedPreventions.map(p => `${name(p.seat)}的${journalRoleName(p.role)}`).join('、')}` : ''}${event.originActionId ? `；来源行动：${event.originActionId}` : ''}。`;
    case 'life.changed': return `${name(event.seat)}${event.alive ? '复活' : '死亡'}。`;
    case 'life.announced': return `公告：${name(event.seat)}${event.alive ? '复活' : '死亡'}。`;
    case 'effect.changed': return `${name(event.sourceSeat)}的${journalRoleName(event.role)}使${name(event.targetSeat)}的${event.kind === 'drunk' ? '醉酒' : '中毒'}效果${{ active: '生效', suspended: '暂停', ended: '结束' }[event.state]}（效果 ${event.effectId}${event.key ? `；${event.key}` : ''}）${event.originActionId ? `；来源行动：${event.originActionId}` : ''}。`;
    case 'status.changed': return `${name(event.seat)}：${statusText(event.before)} → ${statusText(event.after)}。`;
    case 'privateState.changed': return `${name(event.ownerSeat)}的${journalRoleName(event.role)}${event.key === 'protection' ? '保护' : '主人'}状态${event.state === 'active' ? '生效' : '结束'}；目标：${name(event.targetSeat)}。`;
    case 'identity.changed': return `${name(event.seat)}的角色从${journalRoleName(event.before)}变为${journalRoleName(event.after)}。`;
    case 'ruling.made': {
      const answer = event.rule === 'chooseRole' && typeof event.answer === 'string' ? journalRoleName(event.answer)
        : event.rule === 'chooseAlignment' && (event.answer === 'good' || event.answer === 'evil') ? faction(event.answer) : answerText(event.answer, name);
      return `${ability(event)}；裁定依据：${rule(event.rule)}${target(event)}${event.selectedRole ? `；选择角色：${journalRoleName(event.selectedRole)}` : ''}；答案：${answer}。`;
    }
    case 'registration.resolved': {
      const identity = (value: typeof event.before) => 'role' in value ? `${journalRoleName(value.role)}、${teamNames[value.team]}、${faction(value.alignment)}` : statusText(value);
      return `${name(event.seat)}的${{ role: '角色', alignment: '阵营', status: '状态' }[event.reading]}判定（询问者：${event.askerSeat === null ? '无' : name(event.askerSeat)}）：${identity(event.before)} → ${identity(event.after)}。`;
    }
    case 'setup.applied': return `${ability(event)}；设置依据：${rule(event.rule)}${event.countDelta === undefined ? '' : `；数量调整：${event.countDelta >= 0 ? '+' : ''}${event.countDelta}`}${target(event)}${event.selectedRole ? `；认知角色：${journalRoleName(event.selectedRole)}` : ''}。`;
    case 'rule.applied': return `${ability(event)}；规则：${rule(event.rule)}${target(event)}${event.votesBefore === undefined ? '' : `；票重 ${event.votesBefore} → ${event.votesAfter ?? '未指定'}`}${event.winner ? `；${faction(event.winner)}阵营获胜` : ''}。`;
    default: return unreachable(event);
  }
}

export function personalJournalEntries(entries: readonly JournalEntry[], selfSeat: number | undefined): JournalEntry[] {
  if (selfSeat === undefined) return [];
  return entries.filter(entry => {
    if (entry.event.type === 'grimoire.display' || entry.event.type === 'information.received') return entry.event.recipientSeat === selfSeat;
    if (entry.event.type === 'choice.made' || entry.event.type === 'choice.passed') return entry.event.chooserSeat === selfSeat;
    return entry.actorSeat === selfSeat;
  });
}
export function ownInformationEntries(entries: readonly JournalEntry[], selfSeat: number | undefined) {
  return entries.filter((entry): entry is JournalEntry & { event: Extract<JournalEvent, { type: 'information.received' }> } => entry.event.type === 'information.received' && entry.event.recipientSeat === selfSeat);
}
export function informationReceipt(entry: JournalEntry & { event: Extract<JournalEvent, { type: 'information.received' }> }, epoch: string, name = defaultName): NightInformation {
  const { actualMessage: message, displayRole, channel } = entry.event;
  const base: NightInformation = { id: `${epoch}:${entry.id}`, channel, messageType: message.type, sourceRoleId: displayRole ? journalRoleId(displayRole) : '', sourceLabel: displayRole ? undefined : '当时角色未知', round: entry.phase === 'night' ? entry.day + 1 : Math.max(1, entry.day), phaseLabel: journalPhase(entry), playerIds: [], text: renderInformation(message, name) };
  switch (message.type) {
    case 'identity': return { ...base, roleId: journalRoleId(message.role) };
    case 'evilNeighborPairs': case 'evilNeighborCount': case 'demonMinionDistance': case 'deadEvilCount': return { ...base, value: message.count };
    case 'twoPlayersOneRole': return { ...base, playerIds: message.players.map(p => String(p.seat)), roleId: journalRoleId(message.role) };
    case 'demonAmongTwo': return { ...base, playerIds: message.players.map(p => String(p.seat)), value: message.yes };
    case 'playerRole': case 'executedRole': return { ...base, playerIds: [String(message.player.seat)], roleId: journalRoleId(message.role) };
    case 'noTownsfolk': case 'noOutsiders': case 'noMinions': case 'noExecutionToday': return { ...base, empty: true };
    case 'evilRecognition': return { ...base, sourceLabel: '邪恶互认', recognition: { demonId: String(message.demon.seat), minionIds: message.minions.map(p => String(p.seat)) } };
    case 'demonBluffs': return { ...base, sourceLabel: '恶魔伪装', roleIds: message.bluffs.map(journalRoleId) };
    default: return unreachable(message);
  }
}
