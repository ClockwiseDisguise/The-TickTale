import type { NightAction } from '../model';
import { roleById } from '../../../shared/roles/catalog';

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const actionLabels: Readonly<Record<string, string>> = {
  'accept-nomination': '确认提名', 'mayor-victory': '镇长胜利', 'virgin-execution': '贞洁者立即处决提名者',
  kill: '死亡结算', poison: '施加中毒', protect: '施加保护', master: '设定主人',
  'settle-poison': '结算旧毒', assassinate: '刺杀', 'protect-execution': '保护免于处决',
  curse: '施加诅咒', madness: '疯狂要求', transform: '变更角色', fear: '恐惧目标', charge: '蓄力',
  'kill-character': '袭击角色', observe: '夜间观察', exorcise: '驱魔', 'guess-role': '猜测角色',
  inebriate: '使角色醉酒', exchange: '交换角色', resurrect: '复活目标', charm: '舞蛇查验',
};

export type ConfirmationPresentation = {
  prompt?: string;
  historyPrompt?: string;
  actionLabel: string;
  targetSeats: number[];
  roleIds: string[];
  emptyChoiceText?: string;
  deathPreview: boolean;
};

/** Describe the authorized reference, without deriving eligibility or an eventual result. */
export function confirmationPresentation(action: NightAction, actorSeat?: number): ConfirmationPresentation {
  const reference = record(action.decision?.reference ?? action.cardReference);
  const operation = typeof reference.action === 'string' ? reference.action : '';
  const madnessRuling = operation === 'madness' && (action.decision?.type ?? action.decisionType) === 'madness';
  const name = roleById(action.roleId)?.name ?? '本次行动';
  const values = Array.isArray(reference.targets) ? reference.targets : typeof reference.target === 'number' ? [reference.target] : [];
  const targetSeats = values.filter((value): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0);
  // A Slayer's reference.role is private actual identity, not a role selected by
  // the actor. Only these explicit operations carry a chosen role parameter.
  const selectedRole = operation === 'kill-character' ? reference.chosenRole : operation === 'guess-role' ? reference.guessedRole
    : ['madness', 'transform', 'inebriate'].includes(operation) ? reference.role : undefined;
  const roleIds = typeof selectedRole === 'string' && selectedRole ? [selectedRole] : [];
  let prompt: string | undefined;
  switch (operation) {
    case 'kill': {
      const attackNumber = typeof reference.attackNumber === 'number' && Number.isSafeInteger(reference.attackNumber) && reference.attackNumber > 0 ? reference.attackNumber : undefined;
      prompt = attackNumber ? `${name}第 ${attackNumber} 次选择杀害：`
        : actorSeat !== undefined && targetSeats.length === 1 && targetSeats[0] === actorSeat ? `${name}选择杀害自己：` : `${name}选择杀害：`;
      break;
    }
    case 'poison': prompt = `${name}选择下毒：`; break;
    case 'protect': prompt = `${name}选择保护：`; break;
    case 'protect-execution': prompt = `${name}选择保护其明天免于处决死亡：`; break;
    case 'master': prompt = `${name}选择的主人是：`; break;
    case 'settle-poison': prompt = `${name}昨晚下毒的目标即将死亡并解除旧毒：`; break;
    case 'assassinate': prompt = `${name}选择刺杀：`; break;
    case 'curse': prompt = `${name}选择诅咒：`; break;
    case 'madness': prompt = madnessRuling ? '请裁定该玩家是否违反疯狂要求，并决定是否处决：' : `${name}选择让该玩家明天疯狂证明：`; break;
    case 'transform': prompt = `${name}选择变更角色：`; break;
    case 'fear': prompt = `${name}选择了恐惧目标：`; break;
    case 'charge': prompt = `${name}今晚选择了蓄力。`; break;
    case 'kill-character': prompt = `${name}选择袭击角色：`; break;
    case 'observe': prompt = `${name}选择观察：`; break;
    case 'exorcise': prompt = `${name}选择驱魔：`; break;
    case 'guess-role': prompt = `${name}猜测该玩家的角色是：`; break;
    case 'inebriate': prompt = `${name}选择使以下角色醉酒三天三夜：`; break;
    case 'exchange': prompt = '恶魔选择交换以下两名玩家的角色：'; break;
    case 'resurrect': prompt = `${name}选择复活：`; break;
    case 'charm': prompt = '舞蛇人选择了以下玩家：'; break;
    case 'virgin-execution': prompt = '贞洁者首次被镇民提名，立即处决提名者：'; break;
    case 'accept-nomination': prompt = '请确认本次提名：'; break;
    case 'mayor-victory': prompt = '镇长获胜条件已达成，请确认宣布获胜：'; break;
  }
  if (reference.ability === 'slayer') prompt = '猎手发动了技能，请确认并公布结果：';
  const actual = record(action.cardActualResult);
  const executionDecision = actual.type === 'ruling.made' && typeof actual.answer === 'boolean' ? actual.answer
    : actual.type === 'action.resolved' && actual.outcome === 'scheduled' ? true
    : actual.type === 'action.resolved' && actual.outcome === 'noChange' ? false : undefined;
  const historyPrompt = madnessRuling ? actual.type === 'execution.resolved' ? '疯狂裁定触发处决：'
    : executionDecision === true ? '疯狂裁定决定处决：'
    : executionDecision === false ? '疯狂裁定决定不处决：' : '疯狂裁定已结算：'
    : operation === 'settle-poison' ? `${name}昨晚下毒的目标已结算死亡并解除旧毒：`
    : operation === 'mayor-victory' ? '镇长获胜已确认：' : operation === 'accept-nomination' ? '已确认本次提名：'
    : operation === 'charm' ? '舞蛇人选择了：' : operation === 'virgin-execution' ? '贞洁者能力触发，处决提名者：'
    : reference.ability === 'slayer' ? '猎手发动技能，已公布结果：' : prompt;
  return { prompt, historyPrompt, actionLabel: reference.ability === 'slayer' ? '猎手发动技能' : madnessRuling ? '疯狂处决裁定' : actionLabels[operation] ?? '能力结算',
    targetSeats, roleIds, ...(operation === 'charge' ? { emptyChoiceText: '蓄力' } : {}),
    deathPreview: ['kill', 'settle-poison', 'assassinate', 'kill-character'].includes(operation),
  };
}

/** A ruling may contain the chosen message before the recipient actually receives it. */
export function storytellerInformationState(action: NightAction): {
  delivered: boolean;
  footer: '尚未发送' | '等待送达' | '已发送';
  fallbackPrompt: string;
} | undefined {
  if (!action.information && action.content?.type !== 'information') return undefined;
  if (action.cardStage === 'delivered') return { delivered: true, footer: '已发送', fallbackPrompt: '已发送的信息：' };
  if (action.cardStage && ['accepted', 'settled', 'completed'].includes(action.cardStage)) {
    return { delivered: false, footer: '等待送达', fallbackPrompt: '待送达的信息：' };
  }
  return { delivered: false, footer: '尚未发送', fallbackPrompt: '待发送的信息：' };
}
