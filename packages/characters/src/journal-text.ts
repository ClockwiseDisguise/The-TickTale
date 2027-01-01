import { publicRoleDescription } from '@ticktale/content/roles';
import { interactionDescriptions } from '@ticktale/content/interaction-rules';
import { ALCHEMIST_GUESS_ROLES } from './interactions/alchemist/ability-policy.js';
import { STORYTELLER_SEAT, tableRole, type JournalEntry, type JournalEvent } from '@ticktale/core';
import { alchemistReceipt, anonymousClaimText, renderInformation } from './reference.js';
import { tableAbilityNames, tableClaimText, tableChoiceText } from './table/text.js';
import { announcementText, choiceContextText, effectClause, privateStateClause, groupChoiceClause, playerChoiceVerb, quotedClaim } from './journal-copy.js';
export { announcementText, choiceContextText, effectClause, privateStateClause, groupAnswer, groupChoiceClause, playerChoiceVerb, quotedClaim } from './journal-copy.js';
export { tableAbilityNames, tableAnnouncement, tableClaimText, tableChoiceText, tableNoticeClause } from './table/text.js';

const abilityNames: Record<string, string> = {
  ...tableAbilityNames,
  information: '获取信息', divination: '占卜', executionInformation: '获知处决角色', protection: '保护',
  deathInformation: '死亡后获取信息', setup: '开局设置', identityEffect: '认知身份效果', master: '选择主人',
  voteSettlement: '投票结算', winCondition: '胜负判定', winClaim: '胜利条件', poison: '投毒', recognition: '邪恶互认', kill: '夜间击杀',
  succession: '恶魔传位', settlePoison: '结算旧中毒', redirect: '转移死亡', shot: '猎手射击', nomination: '提名触发',
  grimoire: '查看魔典', takeover: '接任恶魔', decision: '说书决策', passive: '被动能力',
  survival: '首次免死', surviveFirstDeath: '首次假死', assassinate: '刺杀',
  drink: '共饮醉酒', inebriate: '施加醉酒', intoxicate: '施加醉酒', drunk: '遗恨醉酒', drunkenness: '全员醉酒',
  gamble: '猜测角色', exorcise: '驱魔', exorcism: '驱魔', resurrection: '复活', resurrect: '复活',
  regurgitate: '反刍复活', charge: '蓄力', gossip: '公开造谣', statement: '记录造谣', performance: '歌伶演出',
  outsiders: '获知外来者', appearance: '表现死亡', preventExecutionDeath: '处决免死',
  death: '能力致死', deathDefault: '默认自选', proxyChoice: '说书人代选', deathKill: '月之子致死',
  charm: '交换身份', exchange: '交换角色', transform: '改变角色', gainAbility: '获取能力', turnEvil: '转为邪恶阵营',
  chosen: '被选反应', curse: '施加诅咒', 'curse-death': '诅咒致死', madness: '疯狂判定',
};
const ruleNames: Record<string, string> = {
  redHerring: '设置占卜干扰项', outsiderDelta: '调整外来者数量', disguise: '设置认知角色',
  nominationInvalidated: '提名作废', ballotAdjusted: '修正票重', abilityConsumed: '消耗本局能力', immediateExecution: '立即处决',
  redirect: '转移死亡', 'saint-executed': '圣徒死于处决', 'mayor-three-alive': '镇长三人存活胜利',
  'vortox-no-execution': '涡流在场且白天无人被处决', 'good-twin-executed': '善良双子被处决',
  'klutz-evil-choice': '呆瓜公开选择了邪恶玩家', 'mastermind-execution': '主谋额外白天发生处决',
  'mastermind-no-execution': '主谋额外白天无人被处决',
  confirm: '确认', choosePlayer: '选择玩家', chooseRole: '选择角色', chooseAlignment: '选择阵营', registerPlayer: '身份登记裁定', number: '数量裁定',
  pairInformation: '组合信息裁定', information: '信息裁定', dreamerInformation: '筑梦师信息裁定',
  savantInformation: '博学者信息裁定', artistInformation: '艺术家问答裁定', madness: '疯狂违背裁定',
  booleanRuling: '是非裁定', recognition: '互认确认', bluffs: '恶魔伪装',
  freeform: '说书裁定', registration: '身份判定',
  appearedDead: '表现为死亡',
};
const outcomes = { effective: '生效', ineffective: '未生效', noChange: '无变化', passed: '放弃', scheduled: '已安排后续结算' };
const reasonNames: Record<string, string> = {
  impaired: '醉酒或中毒', simulated: '模拟能力', 'source-impaired': '来源玩家醉酒或中毒',
  vortox: '受涡流影响', abilityGained: '已获得所选角色能力', 'philosopher-inactive': '哲学家能力未生效',
  nightSuppressed: '本夜受驱魔影响，无法杀人',
  notDemon: '目标未被视为恶魔', notTownsfolk: '未被视为镇民',
  'all-demons-dead': '所有恶魔均已死亡', 'two-players-left': '存活玩家已不足三人',
  'vortox-no-execution': '涡流在场且白天无人被处决', 'good-twin-executed': '镜像双子中的善良双子被处决',
  'klutz-evil-choice': '呆瓜死亡后公开选择了邪恶玩家',
  'mastermind-execution': '主谋额外白天发生处决', 'mastermind-no-execution': '主谋额外白天无人被处决',
  notDead: '目标并非死亡状态',
};
/** Shared by the live result, compact log and detailed replay. The winner is shown separately. */
const verdictReasons: Readonly<Record<string, string>> = {
  'storyteller-executed': '说书人被处决',
  'saint-executed': '圣徒因处决死亡，其阵营落败',
  'mayor-three-alive': '镇长在场，仅剩三名玩家存活且今日无人被处决',
  'all-demons-dead': '所有恶魔均已死亡',
  'two-players-left': '存活玩家已不足三人',
  'vortox-no-execution': '涡流在场且今天无人被处决',
  'good-twin-executed': '善良双子被处决',
  'klutz-evil-choice': '呆瓜死亡后公开选择了邪恶玩家，其阵营落败',
  'mastermind-execution': '主谋的额外白天发生了处决，被处决者的阵营落败',
  'mastermind-no-execution': '主谋的额外白天无人被处决',
  'heretic-inverted': '异端分子在场，本局胜负结果反转',
  'fearmonger-executed': '恐惧之灵提名的目标死于处决',
  'goblin-executed': '哥布林公开宣称了自己的身份，随后死于处决',
  'ability-triggered': '一项能力触发了胜负条件',
  'damsel-guessed': '爪牙猜中了落难少女',
  'alsaahir-correct-guess': '戏法师正确指认了所有恶魔和爪牙',
  'lleech-mastermind-inactive': '痢蛭的宿主已死亡，主谋失去了延续游戏的能力',
  'leviathan-good-executions': '利维坦在场，善良玩家已累计被处决两次',
  'leviathan-day-five': '利维坦存活至第 5 天黄昏',
  'leviathan-grandchild-executed': '利维坦在场，祖母的孙子死于处决',
  'leviathan-mayor-day-five': '利维坦与镇长均存活，第 5 天无人被处决',
  'leviathan-innkeeper': '利维坦提名了旅店老板保护的玩家，该玩家被处决',
  'leviathan-monk': '利维坦提名了僧侣保护的玩家，该玩家被处决',
  'leviathan-exorcist': '利维坦提名了驱魔人选择的玩家，该玩家被处决',
  'leviathan-soldier': '利维坦提名的士兵被处决',
  'cult-joined': '所有存活的善良玩家都同意加入教派',
  'summoner-failed': '召唤师未能召唤出恶魔',
};

export function verdictReasonText(reason: string, winner: 'good' | 'evil'): string | undefined {
  if (reason === 'al-hadikhia-mastermind') return winner === 'evil'
    ? '主谋仍存活，哈迪寂亚被处决当晚选中的三名善良玩家都选择了生'
    : '主谋仍存活，哈迪寂亚被处决当晚未能让三名善良玩家都选择生';
  return verdictReasons[reason] ?? (/[\u4e00-\u9fff]/u.test(reason) ? reason : undefined);
}

const interactionStages: Readonly<Record<string, string>> = {
  characterCandidates: '可选角色', playerChoiceCandidates: '可选玩家', roleChangeConstraint: '可变成的角色',
  duplicateRole: '重复角色的限制', alignmentDecision: '阵营判断', qualifiesDeath: '命中条件',
  interceptDeathLink: '连带死亡', winCondition: '胜负条件', roleChangeTarget: '换角人选',
  wakePrediction: '唤醒安排', informationCandidates: '可告知的信息', abilityRetention: '能力保留',
  succession: '角色继任', alignmentChange: '阵营变化', roleChange: '角色变化', malfunctionEvidence: '数学家的失常判断',
};

function interactionText(event: Extract<JournalEvent, { type: 'interaction.applied' }>) {
  if (event.ruleId === 'mastermind-vigormortis' && event.stage === 'abilityRetention')
    return '亡骨魔杀死的主谋保留能力，亡骨魔死亡后仍然有效。';
  if (event.ruleId === 'lleech-mastermind' && event.stage === 'interceptDeathLink')
    return '痢蛭的宿主死于处决。主谋能力生效，痢蛭存活但失去能力，游戏进入额外一天。';
  if (event.ruleId === 'al-hadikhia-mastermind' && event.stage === 'winCondition')
    return '主谋能力生效。被处决的哈迪寂亚今晚选择三名玩家，只有三人均为善良且都选择生，邪恶阵营才获胜。';
  if (event.stage === 'winCondition' && (event.ruleId === 'preacher-summoner' || event.ruleId === 'summoner-courtier')) {
    const cause = event.ruleId === 'preacher-summoner' ? '被传教士选中' : '因侍臣醉酒';
    return `召唤师${cause}，说书人暂时代行召唤师能力，游戏继续。`;
  }
  if (event.stage === 'alignmentChange') {
    const restricted = {
      'pit-hag-goon': '莽夫', 'pit-hag-ogre': '食人魔', 'pit-hag-politician': '政客', 'pit-hag-cult-leader': '异教领袖',
    } as Record<string, string>;
    const role = restricted[event.ruleId];
    if (role) return `麻脸巫婆创造的邪恶${role}不能通过自身能力转为善良，阵营不变。`;
  }
  if (event.stage === 'alignmentChange' && event.ruleId === 'boffin-cult-leader')
    return '恶魔通过科学怪人获得异教领袖能力，不能因此转为善良，阵营不变。';
  if (event.stage === 'grimoireDenied' && ['spy-poppy-grower', 'widow-poppy-grower'].includes(event.ruleId)) {
    return '罂粟种植者能力生效，' + (event.ruleId === 'spy-poppy-grower' ? '间谍' : '寡妇') + '不能查看魔典。';
  }
  if (event.stage === 'grimoireMasked' && ['magician-spy', 'magician-widow'].includes(event.ruleId)) {
    return '为' + (event.ruleId === 'magician-spy' ? '间谍' : '寡妇') + '准备的魔典已隐藏恶魔和魔术师的身份与阵营。';
  }
  const rule = interactionDescriptions.find(item => item.id === event.ruleId);
  const pair = rule?.participants.map(journalRoleName).join('与');
  const subject = interactionStages[event.stage];
  return pair && subject ? `${pair}的相克影响了${subject}。` : pair ? `${pair}的相克在本次行动中生效。` : '本次行动受相克规则影响。';
}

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
export function journalRoleId(id: string): string { return publicRoleDescription(id)?.id ?? id; }
export function journalRoleName(id: string): string { return publicRoleDescription(id)?.name ?? tableRole(id)?.name ?? id; }
export function journalPhase(entry: JournalEntry): string { return `第 ${entry.phase === 'night' ? entry.day + 1 : Math.max(1, entry.day)} ${entry.phase === 'night' ? '夜' : '天'}`; }
export function journalAudience(entry: JournalEntry, name = defaultName): string { return entry.audience.kind === 'public' ? '公开' : entry.audience.kind === 'truth' ? '机制真相' : `仅${name(entry.audience.seat)}`; }

function statusText(status: { drunk: boolean; poisoned: boolean; alive?: boolean }): string {
  return [status.drunk ? '醉酒' : '清醒', status.poisoned ? '中毒' : '未中毒', ...(status.alive === undefined ? [] : [status.alive ? '存活' : '死亡'])].join('、');
}
function answerText(answer: Extract<JournalEvent, { type: 'ruling.made' }>['answer'], name: (seat: number) => string): string {
  if (answer === undefined) return '无附加答案';
  if (typeof answer === 'boolean') return answer ? '是' : '否';
  if (typeof answer === 'number' || typeof answer === 'string') return String(answer);
  if (Array.isArray(answer)) return answer.map(value => typeof value === 'number' ? name(value) : Array.isArray(value) ? value.map(id => journalRoleName(id)).join('、') : journalRoleName(value)).join('、') || '无';
  if ('type' in answer) return renderInformation(answer, name);
  if ('seat' in answer && 'role' in answer) return `${name(answer.seat)}获得${journalRoleName(answer.role)}的能力`;
  if ('reference' in answer && 'message' in answer) return `参考：${renderInformation(answer.reference, name)}；实际告知：${renderInformation(answer.message, name)}`;
  if ('message' in answer && 'helpsTeamWin' in answer) return `${renderInformation(answer.message, name)}；${answer.helpsTeamWin ? '有助' : '无助'}当前阵营获胜`;
  if ('message' in answer && !('truths' in answer)) return renderInformation(answer.message, name);
  if ('message' in answer && 'truths' in answer) return `${renderInformation(answer.message, name)}；真假：${answer.truths.map(truth => truth ? '真' : '假').join('、')}`;
  if ('planId' in answer) return '已选定本次信息与登记依据';
  return [answer.role ? journalRoleName(answer.role) : '', answer.team ? teamNames[answer.team] : '', answer.alignment ? faction(answer.alignment) : ''].filter(Boolean).join('、') || '未指定身份';
}

/** Returns text only; the snapshot continues to store the canonical entry itself. */
export function renderJournalEntry(entry: JournalEntry, playerName = defaultName): string {
  const name = (seat: number) => seat === STORYTELLER_SEAT ? '说书人' : playerName(seat);
  const event = entry.event;
  const actor = entry.actorSeat === undefined ? '' : `${name(entry.actorSeat)} · `;
  const ability = (event: { role: string; abilityKey: string }) => `${actor}${journalRoleName(event.role)} · ${abilityNames[event.abilityKey] ?? event.abilityKey}`;
  const target = (event: { targetSeat?: number }) => event.targetSeat === undefined ? '' : `；目标：${name(event.targetSeat)}`;
  const rule = (key: string) => ruleNames[key] ?? key;
  switch (event.type) {
    case 'phrase.triggered': return `说书人确认${name(event.player)}${event.channel === 'public' ? '公开' : '私下'}触发短语，共 ${event.count} 次。`;
    case 'interaction.applied': return interactionText(event);
    case 'attack.declared': {
      const role = journalRoleName(event.role);
      const who = (entry.actorSeat === undefined ? role : `${name(entry.actorSeat)}（${role}）`) + (event.mode === 'simulated' ? '模拟' : '');
      const targets = [...event.targets.map(name), ...event.selectedRole ? [journalRoleName(event.selectedRole)] : []].join('、');
      return who + (event.kind === 'charge' ? '选择蓄力' : event.kind === 'pass' ? '放弃袭击' : '选择袭击' + targets) + '。';
    }
    case 'ability.announced': return announcementText(event, name);
    case 'group-choice.resolved': return groupChoiceClause(event, name) + '。';
    case 'vote.completed': return `${name(event.nominator)}提名${name(event.nominee)}。投票结束，计票结果保密。`;
    case 'vote.handsShown': return `${name(event.nominee)}的公开举手：${event.casts.filter(cast => cast.inFavor).map(cast => `${name(cast.voter)}${cast.votes === undefined ? '' : `（${cast.votes}票）`}`).join('、') || '无人举手'}。`;
    case 'declaration.resolved': return event.died ? `${name(event.target)}死亡。` : '没有发生任何事。';
    case 'grimoire.display': return { authorized: '魔典展示已获批准，等待主动查看。', opened: '已打开魔典。', collapsed: '已收起魔典，可在授权期间再次查看。', ended: '本次魔典展示已结束。' }[event.state];
    case 'game.started': return '对局开始。';
    case 'game.ended': {
      const reason = verdictReasonText(event.reason, event.winner);
      return `${reason ? reason + '。' : ''}${faction(event.winner)}阵营获胜。`;
    }
    case 'phase.changed': return event.stage === 'dawn' ? '天亮了。' : event.stage === 'dusk' ? '入夜了。' : `进入${event.phase === 'night' ? '夜晚' : '白天'}。`;
    case 'public.claim': {
      const claim = event.claim;
      const anonymous = claim.type === 'custom' && anonymousClaimText(claim, name, journalRoleName);
      const extra = tableClaimText(claim, name(event.seat), name);
      if (extra) return extra;
      if (anonymous) return name(event.seat) + anonymous + '。';
      if (claim.type === 'custom' && Number.isSafeInteger(Number(claim.text)) && Number(claim.text) > 0) {
        if (claim.tag === 'magician-wraith') return `${name(event.seat)}以魔术师身份公开猜测${name(Number(claim.text))}是幽魂。`;
        const formula = ALCHEMIST_GUESS_ROLES.find(role => claim.tag === 'alchemist-' + role);
        if (formula) return `${name(event.seat)}以炼金术士身份公开猜测${name(Number(claim.text))}是${journalRoleName(formula)}。`;
      }
      const klutzSeat = claim.type === 'custom' && claim.tag === 'klutz' && Number.isSafeInteger(Number(claim.text)) && Number(claim.text) > 0 ? Number(claim.text) : undefined;
      if (claim.type === 'statement') return quotedClaim(name(event.seat) + '声明', claim.text);
      if (claim.type === 'custom' && claim.tag === 'gossip' && claim.text) return quotedClaim(name(event.seat) + '公开造谣', claim.text);
      const text = claim.type === 'slayer' ? `以猎手身份向${name(claim.target)}开枪`
        : claim.type === 'moonchild' ? `以月之子身份公开选择${name(claim.target)}`
        : klutzSeat !== undefined ? `以呆瓜身份公开选择${name(klutzSeat)}`
        : claim.type === 'custom' && claim.tag === 'gossip' ? '公开造谣'
        : claim.type === 'custom' && claim.tag === 'psychopath' && Number.isSafeInteger(Number(claim.text)) && Number(claim.text) > 0 ? `以精神病患者身份选择杀害${name(Number(claim.text))}`
        : claim.type === 'custom' && claim.tag === 'cultleader' ? '以异教领袖身份邀请所有玩家加入教派'
        : claim.type === 'custom' && claim.tag === 'geling' ? '以歌伶身份邀请所有玩家观看演出'
        : claim.type === 'custom' && claim.tag === 'yishi' && claim.text ? `以驿使身份声明${journalRoleName(claim.text)}在场`
        : claim.type === 'custom' && claim.tag === 'goblin' ? '公开宣称自己是哥布林'
        : claim.type === 'custom' ? `声明「${claim.tag}」${claim.text === undefined ? '' : `并称「${claim.text}」`}`
        : claim.type === 'teamGuess' ? claim.guesses.map(g => `${name(g.target.seat)}是${g.team === 'demon' ? '恶魔' : '爪牙'}`).join('；')
        : claim.guesses.map(g => `${name(g.target.seat)}是${journalRoleName(g.role)}`).join('；');
      return `${name(event.seat)}${claim.type === 'teamGuess' || claim.type === 'roleGuess' ? '公开猜测' : ''}${text}。`;
    }
    case 'nomination.made': return `${name(event.nominator)}提名${name(event.nominee)}。`;
    case 'vote.cast': return renderVoteCasts(event.casts, event.nominee, name);
    case 'vote.settled': return `${name(event.nominator)}提名${name(event.nominee)}：${event.votes}票，门槛 ${event.threshold} 票；${event.invalidated ? '本次提名作废' : event.tied ? '平票' : event.result === 'passed' ? '通过' : '未通过'}。`;
    case 'execution.resolved': return event.seat === STORYTELLER_SEAT ? '说书人被处决。' : `${name(event.seat)}被处决${event.died ? '并死亡' : '，但未死亡'}。`;
    case 'choice.made':
    case 'choice.passed': {
      const targets = event.type === 'choice.made' && 'seats' in event.selection ? event.selection.seats.map(seat => seat === event.chooserSeat ? '自己' : name(seat)).join('、') : '';
      const table = tableChoiceText(event, name(event.chooserSeat) + '（' + journalRoleName(event.displayRole) + '）', targets);
      if (table) return table + '。';
      if (event.type === 'choice.passed') {
        if (event.displayRole === 'geling') return `${name(event.chooserSeat)}未选择演出观众。`;
        return `${name(event.chooserSeat)}（当时角色：${journalRoleName(event.displayRole)}）放弃选择${event.choiceKind === 'player' ? '玩家' : '角色'}。`;
      }
      const role = journalRoleName(event.displayRole);
      const who = `${event.choiceContext ? choiceContextText(event.choiceContext, name) + ' · ' : ''}${name(event.chooserSeat)}（当时角色：${role}）`;
      if ('role' in event.selection) return `${who}选择了${[event.selection.role, ...event.selection.additionalRoles ?? []].map(journalRoleName).join('、')}。`;
      if (event.choiceOperation === 'exchange') return `${who}选择交换${targets}的角色。`;
      if (!targets) return who + '未选择玩家。';
      return playerChoiceVerb(event.choiceContext || event.grantedByOther || event.choiceOperation === 'assign' ? '' : role, targets, who) + '。';
    }
    case 'information.received': {
      if (event.displayRole?.toLowerCase() === 'alchemist' && event.actualMessage.type === 'roleInPlay') {
        return alchemistReceipt(event.actualMessage.role, name(event.recipientSeat)) + '。';
      }
      const channel = event.channel === 'setup' ? '设置' : '能力';
      const role = event.displayRole ? journalRoleName(event.displayRole) : undefined;
      const context = event.actualMessage.type === 'identity' && role === journalRoleName(event.actualMessage.role)
        ? channel
        : `${role ? `当时角色：${role}` : '当时角色未知'}；${channel}`;
      return `${name(event.recipientSeat)}收到信息（${context}）：${renderInformation(event.actualMessage, name)}`;
    }
    case 'information.rulingRecorded': return `${ability(event)}；已记录本次信息裁量依据（${{ truthful: '真实信息', unrestricted: '信息不受真假约束', false: '错误信息', oneTrue: '恰好一真一假', bothFalse: '两条均假', helpful: '有助当前阵营获胜', unhelpful: '无助当前阵营获胜' }[event.policy]}）。`;
    case 'action.started': return `${ability(event)}开始（${event.mode === 'simulated' ? '模拟行动' : '实际行动'}${event.sourceRole ? `；来源角色：${journalRoleName(event.sourceRole)}` : ''}）${event.parentActionId ? `；父行动：${event.parentActionId}` : ''}。`;
    case 'action.resolved': {
      const reasonText = event.reason === 'notTownsfolk'
        ? (event.role === 'virgin' ? '提名者未被视为镇民' : '目标未被视为镇民')
        : event.reason === undefined ? undefined : (reasonNames[event.reason] ?? event.reason);
      return `${ability(event)}：${outcomes[event.outcome]}${target(event)}${reasonText === undefined ? '' : `；原因：${reasonText}`}${event.consideredSeats ? `；判定座位：${event.consideredSeats.map(name).join('、') || '无'}` : ''}${event.referenceMessage ? `；机制参考：${renderInformation(event.referenceMessage, name)}` : ''}${event.originActionId ? `；来源行动：${event.originActionId}` : ''}。`;
    }
    case 'death.resolved': return `${name(event.seat)}死亡结算：${event.outcome === 'killed' ? '死亡' : event.outcome === 'prevented' ? '被阻止' : '无变化'}；来源：${event.sourceSeat === null ? '无来源玩家' : name(event.sourceSeat)}${event.tags.length ? `；标签：${event.tags.join('、')}` : ''}${event.preventedBy?.length ? `；保护：${event.preventedBy.map(p => `${p.seat === null ? '说书人' : name(p.seat)}的${journalRoleName(p.role)}`).join('、')}` : ''}${event.bypassedPreventions?.length ? `；穿透保护：${event.bypassedPreventions.map(p => `${p.seat === null ? '说书人' : name(p.seat)}的${journalRoleName(p.role)}`).join('、')}` : ''}${event.originActionId ? `；来源行动：${event.originActionId}` : ''}。`;
    case 'life.changed': return `${name(event.seat)}${event.alive ? '复活' : '死亡'}。`;
    case 'life.announced': return `公告：${name(event.seat)}${event.alive ? '复活' : '死亡'}。`;
    case 'effect.changed': {
      const source = event.sourceSeat === null ? '说书人' : `${name(event.sourceSeat)}（${journalRoleName(event.role)}）`;
      const clause = effectClause(event, source, name(event.targetSeat), event.targetSeat === event.sourceSeat);
      const detail = `效果 ${event.effectId}${event.key ? '，' + event.key : ''}${event.originActionId ? '，来源行动 ' + event.originActionId : ''}`;
      return `${clause}（${detail}）。`;
    }
    case 'status.changed': return `${name(event.seat)}：${statusText(event.before)} → ${statusText(event.after)}。`;
    case 'privateState.changed': return privateStateClause(event,
      `${name(event.ownerSeat)}（${journalRoleName(event.role)}）`, name(event.targetSeat)) + '。';
    case 'identity.changed': return `${name(event.seat)}的角色从${journalRoleName(event.before)}变为${journalRoleName(event.after)}。`;
    case 'alignment.changed': return `${name(event.seat)}的阵营从${faction(event.before)}变为${faction(event.after)}。`;
    case 'ruling.made': {
      if (event.abilityKey === 'extraDeaths' && Array.isArray(event.answer))
        return `${journalRoleName(event.role)}创造了恶魔，说书人${event.answer.length ? '指定' + event.answer.map(seat => name(Number(seat))).join('、') + '为额外死亡目标' : '未指定额外死亡目标'}。`;
      const answer = event.rule === 'chooseRole' && typeof event.answer === 'string' ? journalRoleName(event.answer)
        : event.rule === 'chooseAlignment' && (event.answer === 'good' || event.answer === 'evil') ? faction(event.answer) : answerText(event.answer, name);
      return `${ability(event)}；裁定依据：${rule(event.rule)}${target(event)}${event.selectedRole ? `；选择角色：${journalRoleName(event.selectedRole)}` : ''}；答案：${answer}。`;
    }
    case 'registration.resolved': {
      const identity = (value: typeof event.before) => 'role' in value ? `${journalRoleName(value.role)}、${teamNames[value.team]}、${faction(value.alignment)}` : statusText(value);
      return `${name(event.seat)}的${{ role: '角色', team: '队伍', alignment: '阵营', status: '状态' }[event.reading]}判定（询问者：${event.askerSeat === null ? '无' : name(event.askerSeat)}）：${identity(event.before)} → ${identity(event.after)}。`;
    }
    case 'setup.applied': return `${ability(event)}；设置依据：${rule(event.rule)}${event.countDelta === undefined ? '' : `；数量调整：${event.countDelta >= 0 ? '+' : ''}${event.countDelta}`}${target(event)}${event.selectedRole ? `；认知角色：${journalRoleName(event.selectedRole)}` : ''}。`;
    case 'rule.applied':
      if (event.redirect) return `因${name(event.redirect.sourceSeat)}的能力，${name(event.redirect.chooserSeat)}${event.targetSeat === undefined ? '' : '原选' + name(event.targetSeat) + '，'}实际目标改为${name(event.redirect.seat)}。`;
      return `${ability(event)}；规则：${rule(event.rule)}${target(event)}${event.votesBefore === undefined ? '' : `；票重 ${event.votesBefore} → ${event.votesAfter ?? '未指定'}`}${event.winner ? `；${faction(event.winner)}阵营获胜` : ''}。`;
    default: return unreachable(event);
  }
}
