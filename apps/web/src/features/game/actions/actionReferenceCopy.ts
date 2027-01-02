import { getCopy } from '../../../shared/i18n';
import { actionTemplate } from './actionText';
import type { NightAction } from '../model';
import { isFormulaOnly } from '@ticktale/characters/reference';
import { roomRoleById } from '../../../shared/roles/roomCatalog';
import { tableConfirmation } from '../table-extras/cards';
import { journalRoleName } from '@ticktale/characters/journal-text';

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const actionLabels: Readonly<Record<string, string>> = {
  'accept-nomination': '确认提名', 'mayor-victory': '镇长胜利', 'virgin-execution': '贞洁者立即处决提名者',
  host: '确认宿主', preach: '确认传教', rescue: '确认寻找', reconfigure: '确认换角', assignMinions: '确认爪牙', information: '确认选择',
  kill: '死亡结算', poison: '施加中毒', protect: '施加保护', master: '设定主人',
  'settle-poison': '结算旧毒', assassinate: '刺杀', 'protect-execution': '保护免于处决',
  curse: '施加诅咒', madness: '疯狂要求', transform: '变更角色', fear: '恐惧目标', charge: '蓄力',
  'kill-character': '袭击角色', observe: '夜间观察', exorcise: '驱魔', 'guess-role': '猜测角色',
  inebriate: '使角色醉酒', exchange: '交换角色', resurrect: '复活目标', charm: '舞蛇查验',
  friend: '选择朋友', gainAbility: '获得能力', selfDrunk: '选择自醉', reveal: '展示守夜人', summon: '召唤恶魔', liveOrDie: '生死选择', caretaking: '确定照看者',
  convert: '转变阵营', changeAlignment: '改变自身阵营', revealKing: '展示国王', introduceDamsel: '告知落难少女在场', learnAbility: '告知获得的能力', grantAbility: '告知授予的能力', twinRecognition: '双子互认', changeCharacters: '更换角色', nightBenefit: '确认选择',
};

export type ConfirmationPresentation = {
  prompt?: string;
  historyPrompt?: string;
  actionLabel: string;
  targetSeats: number[];
  roleIds: string[];
  decisionAnswer?: boolean;
  emptyChoiceText?: string;
  optionLabel?: string;
  playerLabels?: string[];
  pairedRoles?: boolean;
  buttonLabel?: string;
  deathPreview: boolean;
};

/** Describe the authorized reference, without deriving eligibility or an eventual result. */
export function confirmationPresentation(action: NightAction, actorSeat?: number): ConfirmationPresentation {
  const reference = record(action.decision?.reference ?? action.cardReference);
  const operation = typeof reference.action === 'string' ? reference.action : '';
  const madnessRuling = operation === 'madness' && (action.decision?.type ?? action.decisionType) === 'madness';
  const { english, label } = getCopy();
  const name = label(roomRoleById(action.roleId)?.name ?? '本次行动');
  const alignment = (value: unknown) => english ? (value === 'evil' ? 'evil' : 'good') : label(value === 'evil' ? '邪恶' : '善良');
  if (operation === 'no-false-information') {
    return { actionLabel: '跳过告知', targetSeats: [], roleIds: [], deathPreview: false,
      prompt: action.decision?.prompt ?? '没有合法的错误信息，请确认跳过本次告知。',
      historyPrompt: '没有合法的错误信息，已跳过本次告知。', buttonLabel: '确认跳过' };
  }
  const values = Array.isArray(reference.targets) ? reference.targets : typeof reference.target === 'number' ? [reference.target]
    : operation === 'host' && typeof reference.targetSeat === 'number' ? [reference.targetSeat] : [];
  const targetSeats = values.filter((value): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0);
  // A Slayer's reference.role is private actual identity, not a role selected by
  // the actor. Only these explicit operations carry a chosen role parameter.
  const selectedRole = operation === 'kill-character' ? reference.chosenRole : operation === 'guess-role' ? reference.guessedRole
    : ['madness', 'transform', 'inebriate', 'gainAbility', 'summon', 'learnAbility', 'grantAbility', 'reviewChoice'].includes(operation) ? reference.role : undefined;
  const assignment = ['changeCharacters', 'assignMinions', 'reconfigure'].includes(operation);
  const roleIds = assignment && Array.isArray(reference.roles) ? reference.roles.filter((role): role is string => typeof role === 'string') : typeof selectedRole === 'string' && selectedRole ? [selectedRole] : [];
  if (reference.outcome === 'passed') {
    const choice = operation === 'exchange' ? '恶魔选择不交换角色。'
      : operation === 'changeCharacters' ? '没有人选择更换角色。'
      : operation === 'liveOrDie' ? '哈迪寂亚今晚不行动。'
      : operation === 'assassinate' ? '刺客今晚不刺杀，保留机会。'
      : actionTemplate`${name}今晚保留能力。`;
    return { actionLabel: actionLabels[operation] ?? '确认选择', targetSeats: [], roleIds: [], deathPreview: false,
      prompt: '请确认今晚的选择。', emptyChoiceText: choice, historyPrompt: choice, buttonLabel: '确认选择' };
  }
  const accusation = operation === 'madness' && !madnessRuling && targetSeats.length === 2 && !roleIds.length;
  let prompt: string | undefined;
  switch (operation) {
    case 'recognition-blocked': if (reference.sourceRole === 'poppygrower') prompt = '请确认今晚的邪恶阵营相认安排。'; break;
    case 'reviewChoice': prompt = targetSeats.length || roleIds.length ? '请确认玩家的选择，或让玩家重新进行选择：' : '玩家选择本次不使用能力，请确认或让玩家重新进行选择：'; break;
    case 'host': prompt = '痢蛭选择的宿主是：'; break;
    case 'preach': prompt = '传教士向这名玩家传教：'; break;
    case 'rescue': prompt = '巡山人选择寻找这名玩家：'; break;
    case 'reconfigure': prompt = '请确认工程师安排的新角色。'; break;
    case 'assignMinions': prompt = '请确认卡扎力选中的爪牙和各自的角色。'; break;
    case 'friend': prompt = actionTemplate`${name}选择了以下朋友：`; break;
    case 'gainAbility': prompt = actionTemplate`${name}选择获得以下角色的能力：`; break;
    case 'selfDrunk': prompt = '街头风琴手是否选择醉酒至黄昏？'; break;
    case 'reveal': prompt = actionTemplate`${name}选择向该玩家展示守夜人身份：`; break;
    case 'summon': prompt = reference.storytellerTarget ? '请确认你选的玩家和召唤师选的恶魔角色：' : actionTemplate`${name}选择将该玩家变为以下恶魔角色：`; break;
    case 'liveOrDie': prompt = actionTemplate`${name}依次选择了以下三名玩家：`; break;
    case 'caretaking': prompt = '爪牙选择由该玩家照看小怪宝：'; break;
    case 'convert': prompt = '灵言师的秘密词已被说出，请确认该玩家变为邪恶：'; break;
    case 'changeAlignment': prompt = actionTemplate`${name}将变为${alignment(reference.alignment)}阵营：`; break;
    case 'revealKing': prompt = '请向以下恶魔展示国王身份：'; break;
    case 'introduceDamsel':
      if (reference.impaired) return { actionLabel: '确认不发送', targetSeats: [], roleIds: [], deathPreview: false,
        prompt: '落难少女能力失效，本次不向爪牙发送在场信息。', historyPrompt: '落难少女能力失效，未通知爪牙。',
        buttonLabel: '确认不发送' };
      prompt = '请告知以下爪牙，落难少女在场：'; break;
    case 'learnAbility':
      prompt = typeof reference.role === 'string' && isFormulaOnly(reference.role)
        ? '请向炼金术士展示这份配方，该角色原本的能力不会一并获得。' : actionTemplate`${name}将得知自己获得的能力：`;
      break;
    case 'grantAbility': prompt = '请告知本次授予恶魔的能力：'; break;
    case 'twinRecognition': prompt = '请向双子展示彼此的身份：'; break;
    case 'changeCharacters': prompt = '帽匠死亡，邪恶玩家选择更换以下角色：'; break;
    case 'nightBenefit': {
      const rule = typeof reference.role === 'string' ? journalRoleName(reference.role) : undefined;
      prompt = rule ? actionTemplate`按${label(rule)}的相克规则，${name}选择了：` : actionTemplate`${name}今晚选择了：`;
      if (rule && reference.matched && reference.eligible && !reference.impaired && reference.targetEffective !== false
        && reference.state !== 'knownProtected' && reference.protected !== true) {
        prompt = reference.lethal ? actionTemplate`${name}选中了${label(rule)}，若因此死亡就能发动能力。`
          : actionTemplate`${name}选中了${label(rule)}，可发动能力，不会因此死亡。`;
      }
      break;
    }
    case 'kill': {
      if (reference.requiresGoodRegistration) {
        prompt = actionTemplate`${name}选择了以下玩家。仅在该玩家被视为善良时才尝试杀害。`;
        break;
      }
      const attackNumber = typeof reference.attackNumber === 'number' && Number.isSafeInteger(reference.attackNumber) && reference.attackNumber > 0 ? reference.attackNumber : undefined;
      prompt = attackNumber ? actionTemplate`${name}第 ${attackNumber} 次选择杀害：`
        : actorSeat !== undefined && targetSeats.length === 1 && targetSeats[0] === actorSeat ? actionTemplate`${name}选择杀害自己：` : actionTemplate`${name}选择杀害：`;
      break;
    }
    case 'poison': prompt = actionTemplate`${name}选择下毒：`; break;
    case 'protect': prompt = actionTemplate`${name}选择保护：`; break;
    case 'protect-execution': prompt = actionTemplate`${name}选择保护其明天免于处决死亡：`; break;
    case 'master': prompt = actionTemplate`${name}选择的主人是：`; break;
    case 'settle-poison': prompt = actionTemplate`请确认${name}昨晚下毒的目标：`; break;
    case 'assassinate': prompt = actionTemplate`${name}选择刺杀：`; break;
    case 'curse': prompt = actionTemplate`${name}选择诅咒：`; break;
    case 'madness': prompt = madnessRuling ? '请判断这名玩家是否遵守了疯狂要求，并决定是否处决。'
      : accusation ? actionTemplate`${targetSeats[0]}号明天要努力让大家相信${targetSeats[1]}号是邪恶的。`
      : actionTemplate`${name}让这名玩家明天疯狂扮演以下角色：`; break;
    case 'transform': prompt = typeof reference.originalTarget === 'number'
      ? '请确认你选定的玩家和将要变成的角色：' : actionTemplate`${name}选择变更角色：`; break;
    case 'fear': prompt = actionTemplate`${name}选择了恐惧目标：`; break;
    case 'charge': prompt = actionTemplate`${name}今晚的选择是：`; break;
    case 'kill-character': prompt = actionTemplate`${name}选择袭击角色：`; break;
    case 'observe': prompt = actionTemplate`${name}选择观察：`; break;
    case 'exorcise': prompt = actionTemplate`${name}选择驱魔：`; break;
    case 'guess-role': prompt = actionTemplate`${name}猜测该玩家的角色是：`; break;
    case 'inebriate': prompt = actionTemplate`${name}选择使以下角色醉酒三天三夜：`; break;
    case 'exchange': prompt = '恶魔选择交换以下两名玩家的角色：'; break;
    case 'resurrect': prompt = actionTemplate`${name}选择复活：`; break;
    case 'charm': prompt = '舞蛇人选择了以下玩家：'; break;
    case 'virgin-execution': prompt = '贞洁者首次被镇民提名，立即处决提名者：'; break;
    case 'accept-nomination': prompt = '请确认本次提名：'; break;
    case 'mayor-victory': prompt = actionTemplate`镇长的获胜条件已达成，请确认宣布${alignment(reference.winner)}阵营获胜。`; break;
  }
  prompt = tableConfirmation(action.roleId, operation) ?? prompt;
  if (reference.ability === 'slayer') prompt = '猎手选择射杀：';
  const actual = record(action.cardActualResult);
  const executionDecision = actual.type === 'ruling.made' && typeof actual.answer === 'boolean' ? actual.answer
    : actual.type === 'action.resolved' && actual.outcome === 'scheduled' ? true
    : actual.type === 'action.resolved' && actual.outcome === 'noChange' ? false : undefined;
  const historyPrompt = madnessRuling ? actual.type === 'execution.resolved' ? '疯狂裁定触发处决：'
    : executionDecision === true ? '疯狂裁定决定处决：'
    : executionDecision === false ? '疯狂裁定决定不处决：' : '疯狂裁定已结算：'
    : operation === 'summon' && reference.storytellerTarget ? '你选择了玩家，召唤师选择了恶魔角色：'
    : operation === 'transform' && typeof reference.originalTarget === 'number' ? '你最终选定的玩家和角色是：'
    : operation === 'learnAbility' && typeof reference.role === 'string' && isFormulaOnly(reference.role) ? '炼金术士看到的配方是：'
    : operation === 'recognition-blocked' ? '今晚恶魔与爪牙未相认。'
    : operation === 'selfDrunk' ? '街头风琴手是否选择醉酒至黄昏？'
    : operation === 'settle-poison' ? actionTemplate`${name}昨晚下毒的目标是：`
    : operation === 'grantAbility' ? '已授予恶魔的能力：'
    : assignment ? '角色分配结果：'
    : operation === 'mayor-victory' ? '镇长获胜已确认：' : operation === 'accept-nomination' ? '已确认本次提名：'
    : operation === 'charm' ? '舞蛇人选择了：' : operation === 'virgin-execution' ? '贞洁者能力触发，处决提名者：'
    : reference.ability === 'slayer' ? '猎手发动技能，已公布结果：' : prompt;
  return { prompt, historyPrompt, actionLabel: reference.ability === 'slayer' ? '猎手发动技能' : madnessRuling ? '疯狂处决裁定' : actionLabels[operation] ?? '能力结算',
    targetSeats: operation === 'accept-nomination' && targetSeats[0] === targetSeats[1] ? targetSeats.slice(0, 1) : targetSeats, roleIds,
    ...(madnessRuling && executionDecision !== undefined ? { decisionAnswer: executionDecision } : {}),
    ...(assignment && targetSeats.length > 0 && roleIds.length === targetSeats.length ? { pairedRoles: true } : {}),
    ...(accusation ? { playerLabels: ['指认者', '被指认者'] } : {}),
    ...(operation === 'charge' ? { emptyChoiceText: '蓄力', optionLabel: '蓄力' } : {}),
    ...(operation === 'nightBenefit' ? { buttonLabel: '确认选择' } : {}),
    ...(operation === 'recognition-blocked' ? { emptyChoiceText: '今晚不相认' } : {}),
    ...(operation === 'selfDrunk' ? { emptyChoiceText: reference.drunk ? '醉酒至黄昏' : '保持清醒', optionLabel: reference.drunk ? '是' : '否' } : {}),
    ...(['host', 'preach', 'rescue', 'assignMinions', 'reconfigure'].includes(operation) ? { buttonLabel: actionLabels[operation] } : {}),
    deathPreview: !reference.requiresGoodRegistration && ['kill', 'settle-poison', 'assassinate', 'kill-character'].includes(operation),
  };
}

/** A ruling may contain the chosen message before the recipient actually receives it. */
export function storytellerInformationState(action: NightAction, live = false): {
  delivered: boolean;
  footer: '尚未发送' | '等待送达' | '已发送' | '待确认' | '待告知' | '已告知';
  fallbackPrompt: string;
} | undefined {
  if (!action.information && action.content?.type !== 'information') return undefined;
  if (action.cardStage === 'delivered') {
    return { delivered: true, footer: live ? '已告知' : '已发送', fallbackPrompt: live ? '已告知的信息：' : '已发送的信息：' };
  }
  if (action.cardStage && ['accepted', 'settled', 'completed'].includes(action.cardStage)) {
    return { delivered: false, footer: live ? '待告知' : '等待送达', fallbackPrompt: live ? '待告知的信息：' : '待送达的信息：' };
  }
  return { delivered: false, footer: live ? '待确认' : '尚未发送', fallbackPrompt: live ? '待告知的信息：' : '待发送的信息：' };
}
