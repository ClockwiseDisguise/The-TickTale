import type { NightAction, RoomSnapshot } from '../model';
import { ROLES } from '../../../shared/roles/catalog';
import { rolePresentation, type RolePresentation } from './roleCopy';
import { receiptCopy } from './roleReceiptCopy';
import { playerName } from '../text/playerName';
import { confirmationPresentation, storytellerInformationState } from './actionReferenceCopy';
import { storytellerResultCopy } from './roleResultCopy';

export { rolePresentation } from './roleCopy';
const normalize = (id: string) => id.replaceAll('-', '').toLowerCase();
const normalizedPresentations = new Map(Object.entries(rolePresentation).map(([id, presentation]) => [normalize(id), presentation]));
const KNOWN_ROLE_NAMES = new Set<string>([
  ...ROLES.map(role => role.name),
  ...Object.values(rolePresentation).map(item => item.name),
]);

/** Strips a redundant leading `角色名：` prefix when the card header or ability lead already names the role. */
export function stripRolePrefix(text: string): string {
  const match = /^([\u4e00-\u9fa5·]{1,10})[：:]\s*/u.exec(text);
  if (match && KNOWN_ROLE_NAMES.has(match[1]!)) {
    return text.slice(match[0].length);
  }
  return text;
}

export function presentationForRole(id: string): RolePresentation | undefined {
  return normalizedPresentations.get(normalize(id));
}
type Viewer = 'player' | 'storyteller';
const informationTypes = new Set(['information', 'pairInformation', 'dreamerInformation', 'savantInformation', 'artistInformation', 'subjectiveInformation', 'fishermanAdvice', 'informationPlan', 'informationPlanFilter', 'roleListInformation']);
const ownChoiceInformation = new Set(['fortuneteller', 'chambermaid', 'ravenkeeper', 'dreamer', 'seamstress']);
const acceptedStages = new Set(['accepted', 'completed']);
const contentRoles = new Set(['artist', 'gossip', 'juggler', 'klutz', 'moonchild', 'goblin']);
export function roleUsesContentReceipt(action: NightAction): boolean {
  return action.content?.type === 'statement' || !action.grantedByOther && contentRoles.has(normalize(action.roleId));
}
function hasEmptySubmission(action: NightAction): boolean {
  return action.content?.type === 'selection' && !action.targets.length && !action.roleTargets.length && action.status !== 'skipped'
    && (acceptedStages.has(action.cardStage ?? '') || !action.cardStage && action.status === 'done');
}
export function roleSubmittedPrompt(action: NightAction): string | undefined {
  if (action.choiceOperation === 'exchange') return hasEmptySubmission(action) ? '你选择了不交换角色。' : '你选择了交换角色：';
  if (action.grantedByOther) return '你本次提交的选择是：';
  const presentation = presentationForRole(action.roleId);
  if (hasEmptySubmission(action)) return presentation?.emptyChoiceText;
  if (normalize(action.roleId) === 'gambler') return action.roleTargets.length || action.decision?.type === 'chooseRole' ? '你今晚猜测了这名玩家的角色：' : '你今晚选择猜测这名玩家的角色：';
  if (action.choiceOperation === 'kill' && typeof action.choiceIndex === 'number' && (action.choiceTotal ?? 1) > 1) return `你今晚第 ${action.choiceIndex} 次选择了杀害：`;
  return presentation?.submittedPrompt;
}
export function roleActionPrompt(action: NightAction, viewer: Viewer = 'player', snapshot?: RoomSnapshot): string | undefined {
  // Preserve the authorized operation without repeating a source-bearing plugin prefix.
  if (action.grantedByOther) {
    if (viewer === 'storyteller') {
      const raw = action.decision?.prompt ?? action.trigger;
      return raw ? stripRolePrefix(raw) : undefined;
    }
    if (action.decision?.type === 'choosePlayer') return action.choiceOperation === 'exchange'
      ? '请选择两名玩家交换角色，或本次不使用：' : '请选择本次行动的玩家：';
    return action.decision?.type === 'chooseRole' ? '请选择本次行动的角色：' : '请完成本次选择：';
  }
  const decision = action.decision;
  if (viewer === 'storyteller') {
    if (decision?.type === 'recognition') return action.roleId === '__minions' ? '请向爪牙展示恶魔与其他爪牙：' : '请向恶魔展示爪牙：';
    if (decision?.type === 'bluffs') return '请选择 3 个不在场的善良角色作为恶魔伪装：';
    if (decision?.type === 'grimoire') return decision.grimoire?.editable ? '请调整并确认向该玩家展示的魔典：' : '请确认向该玩家展示当前魔典：';
  }
  const presentation = presentationForRole(action.roleId);
  if (!presentation) return undefined;
  if (viewer === 'player') {
    if (decision?.kind === 'storyteller') return presentation.information ? '等待说书人发送信息…' : '当前无需操作';
    if (decision?.type === 'choosePlayer') {
      if (action.choiceOperation === 'kill' && typeof action.choiceIndex === 'number' && (action.choiceTotal ?? 1) > 1) return `请选择第 ${action.choiceIndex} 名不同的杀害目标：`;
      if (normalize(action.roleId) === 'po' && decision.min > 0) return '请选择一名要杀害的玩家（不能与此前重复）：';
      return presentation.targetPrompt;
    }
    if (decision?.type === 'chooseRole' && ['gambler', 'cerenovus', 'pithag'].includes(normalize(action.roleId))) {
      const target = snapshot?.seats.find(seat => action.targets.includes(seat.id) || action.targets.includes(String(seat.number)));
      const targetName = target ? playerName(target.number, target.name) : '所选玩家';
      return normalize(action.roleId) === 'gambler' ? `请猜测${targetName}的角色：` : normalize(action.roleId) === 'cerenovus' ? `请选择${targetName}明天需要疯狂扮演的角色：` : `请选择希望${targetName}变成的角色：`;
    }
    return decision?.type === 'chooseRole' ? presentation.rolePrompt : presentation.playerPrompt;
  }
  if (decision?.type === 'registerPlayer' || decision?.type === 'chooseAlignment') return undefined;
  if (decision?.type === 'informationPlanFilter') {
    const seat = snapshot?.seats.find(seat => seat.number === decision.informationPlanFilter?.targetSeat);
    return `请裁定${seat ? playerName(seat.number, seat.name) : `${decision.informationPlanFilter?.targetSeat ?? ''}号`}在本次查询中的登记结果：`;
  }
  if (decision && informationTypes.has(decision.type)) return presentation.information?.prompt;
  if (decision?.kind !== 'storyteller') return ownChoiceInformation.has(normalize(action.roleId)) ? presentation.information?.prompt : presentation.hostPrompt;
  // A role may have several storyteller branches with different candidate rules.
  // Keep that question's authorized instruction (for example intoxicated Grandmother).
  if (decision?.type === 'choosePlayer') {
    const reference = decision.reference && typeof decision.reference === 'object' && !Array.isArray(decision.reference) ? decision.reference : undefined;
    if (normalize(action.roleId) === 'harpy' && reference?.action === 'madness-death' && Array.isArray(reference.targets)) {
      const names = reference.targets.filter((seat): seat is number => typeof seat === 'number')
        .map(number => playerName(number, snapshot?.seats.find(seat => seat.number === number)?.name));
      if (names.length === 2) return `请选择${names.join('和')}中零至两名存活玩家死亡，将按顺序结算死亡。`;
    }
    return normalize(action.roleId) === 'fortuneteller' ? '请选择占卜师的善良干扰项：' : stripRolePrefix(decision.prompt);
  }
  if (decision?.type === 'chooseRole') return stripRolePrefix(decision.prompt);
  // Confirmation/reference sub-actions retain their backend description and private details.
  return undefined;
}

export function roleWaitingText(action: NightAction, viewer: Viewer, actor = '玩家'): string {
  const presentation = action.grantedByOther ? undefined : presentationForRole(action.roleId);
  if (viewer === 'storyteller') return presentation?.submittedPrompt ? presentation.waitingPrompt.replaceAll('{actor}', actor) : `等待${actor}完成选择…`;
  if (action.grantedByOther) return '等待处理中…';
  if (action.decision?.kind === 'storyteller' && presentation?.information) return '等待说书人发送信息…';
  return presentation?.waitingPrompt.replaceAll('{actor}', actor) ?? '当前无需操作';
}
export function roleReadOnlyPrompt(action: NightAction, viewer: Viewer, snapshot?: RoomSnapshot): string {
  if (viewer === 'storyteller' && action.status === 'waiting') return ({ __minions: '等待向爪牙告知恶魔与其他爪牙。', __demon: '等待向恶魔告知爪牙。', __bluffs: '等待选择并向恶魔发送伪装角色。' } as Record<string, string>)[action.roleId] ?? `${presentationForRole(action.roleId)?.name ?? '本项行动'}尚未开始。`;
  if (viewer === 'storyteller' && !action.cardId && !action.content && !action.decision && action.actionId === action.id)
    return action.status === 'skipped' ? '本项行动已跳过。' : action.status === 'active' ? '本项行动进行中。' : '本项能力未触发。';
  const info = action.information;
  const presentation = action.grantedByOther ? undefined : presentationForRole(action.roleId);
  if (info) {
    const delivery = viewer === 'storyteller' ? storytellerInformationState(action) : undefined;
    if (delivery && !delivery.delivered) return delivery.fallbackPrompt;
    return receiptCopy(action, viewer, snapshot) ?? (viewer === 'storyteller' ? '本次已发送的信息：' : '你本次收到的信息是：');
  }
  if (action.cardStage === 'waitingPlayer') return viewer === 'storyteller' ? ownChoiceInformation.has(normalize(action.roleId)) ? presentation?.information?.prompt ?? '等待玩家提交本次选择：' : presentation?.hostPrompt ?? '等待玩家提交本次选择：' : roleWaitingText(action, viewer);
  if (viewer === 'storyteller') {
    if (action.choiceOperation === 'exchange') return hasEmptySubmission(action) ? '恶魔选择不交换角色。' : '恶魔选择交换角色：';
    if (action.choiceOperation === 'kill' && typeof action.choiceIndex === 'number' && (action.choiceTotal ?? 1) > 1) return `${presentation?.name ?? '本次行动'}第 ${action.choiceIndex} 次选择的杀害目标：`;
    const resultPrompt = storytellerResultCopy(action, snapshot);
    if (resultPrompt) return resultPrompt;
    const targetName = (id: string) => { const seat = snapshot?.seats.find(seat => seat.id === id || String(seat.number) === id); return seat ? playerName(seat.number, seat.name) : /^\d+$/.test(id) ? `${id}号` : '本次目标'; };
    const targets = action.targets.map(targetName).join('、');
    const reference = confirmationPresentation(action);
    if (reference.historyPrompt) return reference.historyPrompt;
    const id = normalize(action.roleId);
    if (action.decisionKind === 'storyteller' && action.decisionType === 'choosePlayer' && id === 'fortuneteller') return '占卜师本次选定的干扰项：';
    if (id === 'monk' && targets) return `僧侣选择保护${targets}：`;
    if (id === 'snakecharmer' && targets) return `舞蛇人选择了${targets}：`;
    if (id === 'philosopher') return action.roleTargets.length ? '哲学家选择获得以下角色的能力：' : hasEmptySubmission(action) ? '哲学家保留了本局能力。' : presentation?.historyPrompt ?? '哲学家选择获得能力：';
    if (id === 'seamstress' && hasEmptySubmission(action)) return '女裁缝保留了本局能力。';
    if (id === 'mayor' && action.decisionKind === 'storyteller' && action.decisionType === 'choosePlayer') return targets ? `镇长能力触发，由${targets}替死：` : hasEmptySubmission(action) ? '镇长不替死：' : '镇长替死裁定：';
    if (id === 'virgin') return targets ? `贞洁者首次被${targets}提名：` : '贞洁者首次被提名：';
    return presentation?.historyPrompt ?? action.trigger ?? '本项行动已结算：';
  }
  if (action.content?.type === 'grimoireReceipt') return '你今晚查看了魔典：';
  if (action.content?.type === 'selection' || action.content?.type === 'statement' || action.targets.length || action.roleTargets.length) return roleSubmittedPrompt(action) ?? (action.content?.type === 'statement' ? '你提交的内容是：' : '你提交的选择是：');
  return '当前无需操作';
}
export function roleEmptyChoiceText(action: NightAction, viewer: Viewer): string {
  if (action.cardStage === 'waitingPlayer') return roleWaitingText(action, viewer);
  if (viewer === 'storyteller') return action.result ?? '已结算';
  if (action.grantedByOther) return hasEmptySubmission(action) ? action.choiceOperation === 'exchange' ? '你选择了不交换角色。' : '你本次选择了不使用。' : '当前无需操作';
  return hasEmptySubmission(action) ? presentationForRole(action.roleId)?.emptyChoiceText ?? '你本次未选择目标。' : '当前无需操作';
}
