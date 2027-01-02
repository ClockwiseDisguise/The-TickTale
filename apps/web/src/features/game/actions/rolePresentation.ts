import { getCopy } from '../../../shared/i18n';
import type { NightAction, RoomSnapshot } from '../model';
import { allowsPlayerCount } from '@ticktale/core';
import { ROLES } from '../../../shared/roles/catalog';
import { organGrinderChoice, rolePresentation, type RolePresentation } from './roleCopy';
import { tablePresentations, tableReview, tableSelection } from '../table-extras/cards';
import { receiptCopy } from './roleReceiptCopy';
import { playerName } from '../text/playerName';
import { confirmationPresentation, storytellerInformationState } from './actionReferenceCopy';
import { storytellerResultCopy } from './roleResultCopy';

export { rolePresentation } from './roleCopy';
const normalize = (id: string) => id.replaceAll('-', '').toLowerCase();
const normalizedPresentations = new Map(tablePresentations);
for (const [id, presentation] of Object.entries(rolePresentation)) normalizedPresentations.set(normalize(id), presentation);
const KNOWN_ROLE_NAMES = new Set<string>([
  ...ROLES.map(role => role.name),
  ...Array.from(normalizedPresentations.values(), item => item.name),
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
const acceptedStages = new Set(['accepted', 'completed']);
const contentRoles = new Set(['artist', 'gossip', 'juggler', 'klutz', 'moonchild', 'goblin']);
export function roleUsesContentReceipt(action: NightAction): boolean {
  return action.content?.type === 'statement' || !action.grantedByOther && contentRoles.has(normalize(action.roleId));
}
export function hasEmptySubmission(action: NightAction): boolean {
  return action.content?.type === 'selection' && !action.targets.length && !action.roleTargets.length && action.status !== 'skipped'
    && (acceptedStages.has(action.cardStage ?? '') || !action.cardStage && action.status === 'done');
}
export function canPassSelection(decision: NightAction['decision']): boolean {
  return !!decision && allowsPlayerCount(decision, 0) && (decision.type !== 'chooseRole' || decision.allowNone);
}

type SelectionCopy = Partial<Pick<RolePresentation, 'waitingPrompt' | 'submittedPrompt' | 'passLabel' | 'emptyChoiceText' | 'emptyOptionLabel'>> & {
  prompt?: string;
  toggle?: { on: string; off: string };
};

/** Describe the current question, including when the storyteller takes over a player's turn. */
export function playerSelectionCopy(action: NightAction, snapshot?: RoomSnapshot, live = false): SelectionCopy {
  const decision = action.decision;
  const { english, label, seat: seatLabel } = getCopy();
  const optional = canPassSelection(decision);
  const roleChoice = (decision?.type ?? action.decisionType) === 'chooseRole' || action.roleTargets.length > 0;
  const context = action.choiceContext ?? decision?.choiceContext;
  if (action.choiceOperation === 'assign') return {
    prompt: decision?.prompt ?? action.trigger, waitingPrompt: '等待{actor}分配角色…', submittedPrompt: '你的角色分配：',
  };
  if (context && !action.grantedByOther) return {
    prompt: decision?.prompt ?? action.trigger,
    waitingPrompt: `等待{actor}选择（${context}）…`,
    submittedPrompt: english ? label(context) + ' · Your choice' : `${context} · 你选择了：`,
  };
  if (action.choiceOperation === 'exchange') return {
    prompt: optional ? '请选择两名玩家交换角色，或不交换。' : '请选择两名玩家交换角色。',
    waitingPrompt: '等待{actor}决定是否交换角色…', submittedPrompt: '你选择了交换角色：',
    passLabel: '不交换角色', emptyChoiceText: live ? '该玩家选择了不交换角色。' : '你选择了不交换角色。',
  };
  if (action.grantedByOther) {
    if (context === '奸佞') return {
      prompt: '奸佞：请选择一名玩家。若他是善良的，他死亡。', waitingPrompt: '等待{actor}使用奸佞能力选择玩家…',
      submittedPrompt: '你使用奸佞能力选择了：',
    };
    if (context === '书生') return {
      prompt: '书生：请选择一名玩家，使其死亡。', waitingPrompt: '等待{actor}使用书生能力选择玩家…',
      submittedPrompt: '你使用书生能力选择了：',
    };
    // A granted choice uses the chooser's visible identity, never its usual action or the hidden source.
    if (roleChoice && optional) return {
      prompt: '请选择一个同类型的新角色，或保留原角色。', waitingPrompt: '等待{actor}决定是否更换角色…',
      submittedPrompt: '你选择更换为：', passLabel: '保留原角色', emptyChoiceText: live ? '该玩家选择了保留原角色。' : '你选择了保留原角色。',
    };
    return { prompt: roleChoice ? '请选择本次行动的角色。' : '请选择本次行动的玩家。',
      waitingPrompt: roleChoice ? '等待{actor}选择角色…' : '等待{actor}完成选择…',
      submittedPrompt: '你本次提交的选择是：', passLabel: '本次不使用', emptyChoiceText: '本次未使用能力。' };
  }
  const id = normalize(action.roleId);
  const base = presentationForRole(id);
  const copy: SelectionCopy = {
    prompt: roleChoice ? base?.rolePrompt : (live ? base?.liveTargetPrompt ?? base?.targetPrompt : base?.targetPrompt),
    waitingPrompt: base?.waitingPrompt, submittedPrompt: base?.submittedPrompt,
    passLabel: base?.passLabel,
    emptyChoiceText: live ? base?.liveEmptyChoiceText ?? base?.emptyChoiceText : base?.emptyChoiceText,
    emptyOptionLabel: base?.emptyOptionLabel,
  };
  const night = action.round ?? (action.phaseKey?.startsWith('N') ? Number(action.phaseKey.slice(1)) : snapshot?.round);
  const question = decision?.prompt ?? action.trigger ?? '';
  const count = decision?.max ?? (action.targetCount || action.targets.length);
  if (action.choiceOperation === 'kill' && action.choiceIndex && (action.choiceTotal ?? 1) > 1) {
    const index = action.choiceIndex;
    if (english) return { prompt: 'Choose target ' + index + ' to kill.' + (index > 1 ? ' Choose a different player.' : ''),
      waitingPrompt: 'Waiting for {actor} to choose target ' + index + '…', submittedPrompt: 'Kill target ' + index };
    return { prompt: `请选择第 ${index} 名杀害目标${index > 1 ? '，不能与此前重复' : ''}。`,
      waitingPrompt: `等待{actor}选择第 ${index} 名杀害目标…`, submittedPrompt: `你今晚第 ${index} 次选择了杀害：` };
  }
  if (id === 'deathruler' && optional) {
    return { ...copy, prompt: english ? 'Nobody died by execution today. Choose up to ' + count + ' players. You may pass.' : `今天无人因处决死亡，可选择至多 ${count} 名玩家，也可不选。` };
  }
  if (id === 'vizier' && optional && decision?.type === 'choosePlayer' && count === 1) {
    const nominee = snapshot?.seats.find(seat => decision.candidates.includes(seat.number));
    return { ...copy, prompt: english ? 'Execute ' + (nominee ? playerName(nominee.number, nominee.name) : 'the nominee') + ' immediately?' : `是否立即处决${nominee ? playerName(nominee.number, nominee.name) : '被提名者'}？`,
      toggle: { on: '立即处决', off: '不发动' }, emptyChoiceText: live ? '该玩家选择不发动。' : '你选择不发动。' };
  }
  if (id === 'organgrinder' && optional && decision?.type === 'choosePlayer' && count === 1) {
    return { ...copy, toggle: organGrinderChoice };
  }
  if (id === 'engineer' && roleChoice && decision && !optional) {
    return { ...copy, prompt: '请再选一个不同的爪牙角色。', waitingPrompt: '等待{actor}补选一个不同的爪牙角色…' };
  }
  if (id === 'lleech' || id === 'kazali') {
    // A newly acquired Lleech can still need a host on a later night. Prefer the actual step.
    const attack = action.choiceOperation === 'kill' || /死亡|杀害/.test(question);
    if (id === 'lleech' && !attack && (question.includes('宿主') || night === 1)) {
      return { prompt: '请选择一名玩家作为宿主。', waitingPrompt: '等待{actor}选择宿主…', submittedPrompt: '你选择的宿主是：' };
    }
    if (id === 'kazali' && roleChoice) {
      const instruction = stripRolePrefix(decision?.prompt ?? '');
      const target = /^(?:你想让)?(\d+号)成为哪位爪牙？$/.exec(instruction)?.[1];
      if (english && target) return { prompt: 'Which Minion should ' + seatLabel(target.slice(0, -1)) + ' become?', submittedPrompt: 'Chosen Minion' };
      return { prompt: target ? (live ? `卡扎力让${target}成为哪位爪牙？` : instruction) : base?.rolePrompt,
        waitingPrompt: `等待{actor}为${target ?? '所选玩家'}指定爪牙角色…`,
        submittedPrompt: `你为${target ?? '所选玩家'}指定的爪牙角色是：` };
    }
    if (id === 'kazali' && !attack && (question.includes('爪牙') || count > 1 || night === 1 || snapshot?.phase === 'setup')) {
      if (english) return { prompt: 'Choose ' + (count || 'the') + ' players to become Minions.', submittedPrompt: 'Chosen Minions' };
      const players = count ? ` ${count} 名将成为爪牙的玩家` : '将成为爪牙的玩家';
      return { prompt: `请选择${players}。`, waitingPrompt: `等待{actor}选择${players}…`,
        submittedPrompt: '你选择成为爪牙的玩家是：' };
    }
  }
  if (id === 'baojunlegacy') {
    if (english) return { ...copy, prompt: 'Choose ' + (count === 1 ? 'up to one player' : optional ? 'zero or two players' : 'one or two players') + ' in attack order.' };
    const amount = count === 1 ? '零人或一人' : optional ? '零人或两人' : '一人或两人';
    return { ...copy, prompt: `今晚请选择${amount}，按选择顺序攻击。` };
  }
  if (id === 'baojun' && optional) return { ...copy, prompt: '请按攻击顺序选择零至两名玩家。' };
  if (id === 'summoner') {
    if (roleChoice && optional && action.eligibleRoles.length === 1 && ['pukka', 'dianyuzhang'].includes(normalize(action.eligibleRoles[0]!))) {
      const demon = normalize(action.eligibleRoles[0]!) === 'pukka' ? '普卡' : '典狱长';
      return { ...copy, prompt: english ? 'Summon the ' + label(demon) + ' tonight?' : `今晚就召唤${demon}吗？`, waitingPrompt: `等待{actor}决定是否提前召唤${demon}…`,
        toggle: { on: '提前召唤', off: '等到明晚' }, submittedPrompt: '你今晚的选择是：' };
    }
    if (roleChoice && optional) return { ...copy, prompt: '请选择提前召唤的恶魔，或等到明晚。', passLabel: '等到明晚' };
    if (!roleChoice && night === 2) {
      // Older second-night questions had no role name and only Pukka was eligible.
      const demon = question.includes('典狱长') ? '典狱长' : '普卡';
      return { prompt: english ? 'Choose a player to become the ' + label(demon) + '.' : `请选择一名将成为${demon}的玩家。`, waitingPrompt: `等待{actor}选择将成为${demon}的玩家…`,
        submittedPrompt: english ? 'Your choice for the ' + label(demon) : `你选择让这名玩家成为${demon}` };
    }
    if (!roleChoice) return { ...copy, submittedPrompt: '你选择成为恶魔的玩家是：' };
    copy.waitingPrompt = '等待{actor}选择要召唤的恶魔角色…';
  }
  if (id === 'alhadikhia' && optional) copy.prompt = '请依次选择三名玩家，让他们各自决定生死，或今晚不行动。';
  if (id === 'po' && decision) {
    if (optional) copy.waitingPrompt = '等待{actor}选择杀害目标或蓄力…';
    else copy.prompt = '请选择一名与此前不同的杀害目标。';
  }
  if (id === 'gambler' && !roleChoice) {
    return { ...copy, waitingPrompt: '等待{actor}选择要猜测角色的玩家…', submittedPrompt: '你今晚选择猜测这名玩家的角色：' };
  }
  if (roleChoice && ['gambler', 'cerenovus', 'pithag', 'summoner'].includes(id)) {
    const target = snapshot?.seats.find(seat => action.targets.includes(seat.id) || action.targets.includes(String(seat.number)));
    const name = target ? playerName(target.number, target.name) : '所选玩家';
    if (english) {
      const person = target ? name : 'the chosen player';
      const prompt = id === 'gambler' ? 'Guess the character of ' + person + '.'
        : id === 'cerenovus' ? 'Which character must ' + person + ' be mad about being tomorrow?'
        : id === 'pithag' ? 'Choose a new character for ' + person + '.'
        : 'Which Demon should ' + person + ' become?';
      return { ...copy, prompt };
    }
    if (id === 'gambler') return { ...copy, prompt: `请猜测${name}的角色：`, waitingPrompt: '等待{actor}猜测所选玩家的角色…' };
    if (id === 'cerenovus') return { ...copy, prompt: `请选择${name}明天需要疯狂扮演的角色：`, waitingPrompt: '等待{actor}选择明天要扮演的角色…' };
    if (id === 'pithag') return { ...copy, prompt: `请选择希望${name}变成的角色：`, waitingPrompt: '等待{actor}选择新角色…' };
    if (target) copy.prompt = live ? `召唤师让${name}成为哪位恶魔？` : `你想让${name}成为哪位恶魔？`;
  }
  copy.prompt = tableSelection(action, snapshot) ?? copy.prompt;
  return copy;
}

export function roleSubmittedPrompt(action: NightAction): string | undefined {
  const table = tableReview(action, 'player');
  if (table) return table;
  // During submission the draft, including an explicit pass, is still local to the picker.
  if (hasEmptySubmission(action) || action.stage !== 'complete' && canPassSelection(action.decision)) return '你今晚的选择是：';
  if (!action.grantedByOther && normalize(action.roleId) === 'organgrinder' && action.targets.length && action.content?.type !== 'statement') return '你选择了醉至黄昏。';
  return playerSelectionCopy(action).submittedPrompt;
}
export function roleActionPrompt(action: NightAction, viewer: Viewer = 'player', snapshot?: RoomSnapshot, live = false): string | undefined {
  const decision = action.decision;
  if (decision?.kind === 'choose' && (decision.type === 'choosePlayer' || decision.type === 'chooseRole')) {
    return playerSelectionCopy(action, snapshot, live).prompt;
  }
  if (viewer === 'player' && (decision?.kind === 'storyteller' || decision?.type === 'bluffs')) return '当前无需操作';
  if (action.grantedByOther && (action.choiceContext ?? decision?.choiceContext) === '书生') return '书生：请选择一名玩家，使其死亡。';
  if (action.grantedByOther && (action.choiceContext ?? decision?.choiceContext) === '奸佞') return '奸佞：请选择一名玩家。若他是善良的，他死亡。';
  if (action.grantedByOther) return viewer === 'player' ? '请完成本次选择。' : stripRolePrefix(decision?.prompt ?? action.trigger ?? '');
  if (viewer === 'storyteller') {
    const options = decision?.informationPlan?.plan.options;
    if (decision?.information?.value?.type === 'noExecutionToday'
      || options?.length === 1 && options[0]?.message.type === 'noExecutionToday') {
      return live ? '请确认今晚要告知送葬者的信息。' : '请确认送葬者本次收到的信息。';
    }
    if (decision?.type === 'recognition') return decision.prompt;
    if (decision?.type === 'bluffs') {
      const source = normalize(decision.roleId ?? action.roleId);
      if (getCopy().english) return 'Choose ' + decision.max + (source === 'lunatic' ? ' distinct good bluffs for the Lunatic. In-play characters are allowed.' : ' out-of-play good characters as bluffs.');
      if (source === 'lunatic' || decision.prompt.startsWith('疯子')) return `请为疯子选择 ${decision.max} 个不同的善良角色作为伪装，可以选择在场角色。`;
      if (source === 'summoner' || decision.prompt.startsWith('召唤师')) return `请为召唤师选择 ${decision.max} 个不在场的善良角色作为伪装。`;
      return decision.prompt;
    }
    if (decision?.type === 'grimoire') return decision.grimoire?.editable ? '请调整并确认向该玩家展示的魔典：' : '请确认向该玩家展示当前魔典：';
  }
  const presentation = presentationForRole(action.roleId);
  if (!presentation) return undefined;
  if (decision?.type === 'chooseOption' && tablePresentations.has(normalize(action.roleId))) return decision.prompt;
  if (viewer === 'player') return presentation.playerPrompt;
  if (decision?.type === 'registerPlayer' || decision?.type === 'chooseAlignment') return undefined;
  if (decision?.type === 'informationPlanFilter') {
    const seat = snapshot?.seats.find(seat => seat.number === decision.informationPlanFilter?.targetSeat);
    if (getCopy().english) return 'How should ' + (seat ? playerName(seat.number, seat.name) : getCopy().seat(decision.informationPlanFilter?.targetSeat ?? '')) + ' register for this ' + (decision.informationPlanFilter?.reading === 'alignment' ? 'alignment' : 'character') + ' check?';
    return `这次把${seat ? playerName(seat.number, seat.name) : `${decision.informationPlanFilter?.targetSeat ?? ''}号`}视为什么${decision.informationPlanFilter?.reading === 'alignment' ? '阵营' : '身份'}？`;
  }
  if (decision && informationTypes.has(decision.type)) return presentation.information?.prompt;
  if (decision?.kind !== 'storyteller') return live ? presentation.liveHostPrompt ?? presentation.hostPrompt : presentation.hostPrompt;
  // A role may have several storyteller branches with different candidate rules.
  // Keep that question's authorized instruction (for example intoxicated Grandmother).
  if (decision?.type === 'choosePlayer') {
    const reference = decision.reference && typeof decision.reference === 'object' && !Array.isArray(decision.reference) ? decision.reference : undefined;
    if (normalize(action.roleId) === 'harpy' && reference?.action === 'madness-death' && Array.isArray(reference.targets)) {
      const names = reference.targets.filter((seat): seat is number => typeof seat === 'number')
        .map(number => playerName(number, snapshot?.seats.find(seat => seat.number === number)?.name));
      if (names.length === 2 && getCopy().english) return 'Choose who dies, in order, from ' + names.join(' and ') + '. Choose only living players. You may choose neither.';
      if (names.length === 2) return `${names.join('和')}中，谁要因此死亡？请按死亡顺序选择仍存活的玩家，也可以不选。`;
    }
    switch (normalize(action.roleId)) {
      case 'fortuneteller':
      case 'lycanthrope': return presentation.hostTargetPrompt;
      case 'eviltwin': return '选择一名对立阵营的玩家，双方将得知彼此的角色。';
      default: return stripRolePrefix(decision.prompt);
    }
  }
  if (decision?.type === 'chooseRole') return stripRolePrefix(decision.prompt);
  // Confirmation/reference sub-actions retain their backend description and private details.
  return undefined;
}

export function roleWaitingText(action: NightAction, viewer: Viewer, actor = '玩家', live = false): string {
  const { english, label } = getCopy();
  if (english) {
    if (viewer === 'player') return label('轮到你时会提醒你。');
    if (action.decision?.kind === 'storyteller' || action.decisionKind === 'storyteller') return label(live ? '待说书人处理' : '等待说书人完成选择…');
    const subject = actor === '玩家' ? 'the player' : actor;
    if (live) return 'Record the choice for ' + subject + '…';
    const waiting = playerSelectionCopy(action, undefined, live).waitingPrompt;
    if (waiting?.includes('{actor}') && label(waiting) !== waiting) return label(waiting).replaceAll('{actor}', () => subject);
    return 'Waiting for ' + subject + ' to choose…';
  }
  if (viewer === 'player') return '轮到你时会提醒你。';
  if (action.decision?.kind === 'storyteller' || action.decisionKind === 'storyteller') return live ? '待说书人处理' : '等待说书人完成选择…';
  if ((action.decision?.type ?? action.decisionType) === 'chooseOption' || action.decision?.group) return live ? `记录${actor}的选择…` : `等待${actor}完成选择…`;
  const waiting = playerSelectionCopy(action, undefined, live).waitingPrompt;
  if (waiting?.includes('{actor}')) {
    const template = live ? waiting.replace(/^等待/, '记录') : waiting;
    return label(template).replaceAll('{actor}', () => actor);
  }
  return live ? `记录${actor}的选择…` : `等待${actor}完成选择…`;
}
/** A scheduler slot can become active before its decision or receipt arrives. */
export function isPendingSlot(action: NightAction): boolean {
  return (action.status === 'active' || action.status === 'delegated') && !action.decision && !action.content
    && !action.information && !action.targets.length && !action.roleTargets.length;
}

/** Converts a player-facing selection prompt into a concise offline storyteller instruction. */
export function toLiveChoosingPrompt(text: string): string {
  const { label, english } = getCopy();
  if (english && label(text) !== text) return label(text);
  if (/请让玩家|请记录|记录/.test(text)) return text;
  return text
    .replace(/请依次选择/, '请让玩家依次选择')
    .replace(/请先选/, '请让玩家先选')
    .replace(/请再选/, '请让玩家再选')
    .replace(/请猜测/, '请让玩家猜测')
    .replace(/请选择/, '请让玩家选择');
}

export function roleReadOnlyPrompt(action: NightAction, viewer: Viewer, snapshot?: RoomSnapshot, live = false, shown = false): string {
  const { english, label } = getCopy();
  if (action.cardStage === 'waitingPlayer') {
    const seat = snapshot?.seats.find(item => item.id === action.actorId || String(item.number) === action.actorId);
    return roleWaitingText(action, viewer, seat ? playerName(seat.number, seat.name) : undefined, live);
  }
  if (viewer === 'storyteller' && action.status === 'waiting') return ({
    __minions: live ? '待向爪牙告知恶魔与其他爪牙。' : '等待向爪牙告知恶魔与其他爪牙。',
    __demon: live ? '待向恶魔告知爪牙。' : '等待向恶魔告知爪牙。',
    __bluffs: live ? '待选择并向恶魔告知伪装角色。' : '等待选择并向恶魔发送伪装角色。',
  } as Record<string, string>)[action.roleId] ?? (english ? label(presentationForRole(action.roleId)?.name ?? '本项行动') + ' has not started yet.' : `${presentationForRole(action.roleId)?.name ?? '本项行动'}尚未开始。`);
  if (viewer === 'storyteller' && isPendingSlot(action)) return '本项行动进行中。';
  if (viewer === 'storyteller' && !action.cardId && !action.content && !action.decision && !action.information && action.actionId === action.id)
    return action.status === 'skipped' ? '本项行动已跳过。' : '本项能力未触发。';
  const info = action.information;
  const presentation = action.grantedByOther ? undefined : presentationForRole(action.roleId);
  if (info) {
    const delivery = viewer === 'storyteller' ? storytellerInformationState(action, live) : undefined;
    if (delivery && !delivery.delivered) return delivery.fallbackPrompt;
    return receiptCopy(action, viewer, snapshot, live, shown) ?? (viewer === 'storyteller' ? (live ? (shown ? '已告知以下信息：' : '请告知以下信息：') : '本次已发送的信息：') : '你本次收到的信息是：');
  }
  const table = tableReview(action, viewer);
  if (table) return table;
  if (viewer === 'storyteller') {
    if (action.decisionType === 'grimoire') return '已展示魔典。';
    if (action.grantedByOther && action.decisionType === 'chooseRole') return action.roleTargets.length ? '选择的角色：' : '未选择角色。';
    if (action.choiceOperation === 'assign') return '角色分配结果：';
    if (action.choiceContext && !action.grantedByOther) return action.choiceContext + '：';
    if (action.decisionKind === 'storyteller' && !action.preparation) {
      if (normalize(action.roleId) === 'lunatic' && action.decisionType === 'choosePlayer') return '为疯子选定的假爪牙：';
      if (normalize(action.roleId) === 'boffin' && action.decisionType === 'chooseRole') return '为恶魔选定的能力：';
      if (normalize(action.roleId) === 'boffin' && action.decisionType === 'choosePlayer') return '获得能力的恶魔：';
    }
    if (action.decisionKind === 'storyteller' && action.decisionType === 'choosePlayer' && normalize(action.roleId) === 'eviltwin') return '选定的对立双子：';
    if (action.preparation && (action.decisionType === 'choosePlayer' || action.decisionType === 'chooseRole'))
      return presentation?.preparationResult ?? (action.decisionType === 'choosePlayer' ? '开局选定的玩家：' : '开局选定的角色：');
    if (action.choiceOperation === 'exchange') return hasEmptySubmission(action) ? '恶魔选择不交换角色。' : '恶魔选择交换角色：';
    if (action.choiceOperation === 'kill' && typeof action.choiceIndex === 'number' && (action.choiceTotal ?? 1) > 1) return english ? 'Kill target ' + action.choiceIndex : `${presentation?.name ?? '本次行动'}第 ${action.choiceIndex} 次选择的杀害目标：`;
    const resultPrompt = storytellerResultCopy(action, snapshot);
    if (resultPrompt) return resultPrompt;
    const targetName = (id: string) => { const seat = snapshot?.seats.find(seat => seat.id === id || String(seat.number) === id); return seat ? playerName(seat.number, seat.name) : /^\d+$/.test(id) ? `${id}号` : '本次目标'; };
    const targets = action.targets.map(targetName).join(english ? ', ' : '、');
    const reference = confirmationPresentation(action);
    if (reference.decisionAnswer !== undefined) return '是否处决该玩家？';
    if (reference.historyPrompt) return reference.historyPrompt;
    const id = normalize(action.roleId);
    if (id === 'moonchild' && action.decisionKind === 'storyteller' && action.decisionType === 'choosePlayer') return '说书人为月之子代选了以下玩家。';
    if (action.decisionKind === 'storyteller' && action.decisionType === 'choosePlayer' && id === 'fortuneteller') return '占卜师本次选定的干扰项：';
    if (english && targets) {
      if (id === 'monk') return 'The Monk protected ' + targets + '.';
      if (id === 'snakecharmer') return 'The Snake Charmer chose ' + targets + '.';
      if (id === 'mayor') return targets + ' dies instead of the Mayor.';
      if (id === 'virgin') return targets + ' nominated the Virgin for the first time.';
    }
    if (id === 'monk' && targets) return `僧侣选择保护${targets}：`;
    if (id === 'snakecharmer' && targets) return `舞蛇人选择了${targets}：`;
    if (id === 'philosopher') return action.roleTargets.length ? '哲学家选择获得以下角色的能力：' : hasEmptySubmission(action) ? '哲学家保留了本局能力。' : presentation?.historyPrompt ?? '哲学家选择获得能力：';
    if (id === 'seamstress' && hasEmptySubmission(action)) return '女裁缝保留了本局能力。';
    if (id === 'mayor' && action.decisionKind === 'storyteller' && action.decisionType === 'choosePlayer') return targets ? `镇长能力触发，由${targets}替死：` : hasEmptySubmission(action) ? '镇长不替死：' : '镇长替死裁定：';
    if (id === 'virgin') return targets ? `贞洁者首次被${targets}提名：` : '贞洁者首次被提名：';
    return (live ? presentation?.liveHistoryPrompt : undefined) ?? presentation?.historyPrompt ?? action.trigger ?? '本项行动已结算：';
  }
  if (action.content?.type === 'grimoireReceipt') return '你今晚查看了魔典：';
  if (action.content?.type === 'selection' || action.content?.type === 'statement' || action.targets.length || action.roleTargets.length) return roleSubmittedPrompt(action) ?? (action.content?.type === 'statement' ? '你提交的内容是：' : '你提交的选择是：');
  return '当前无需操作';
}
export function roleEmptyChoiceText(action: NightAction, viewer: Viewer, live = false): string {
  if (action.cardStage === 'waitingPlayer') return roleWaitingText(action, viewer, undefined, live);
  if (viewer === 'storyteller') return action.result ?? '已结算';
  return hasEmptySubmission(action) ? playerSelectionCopy(action, undefined, live).emptyChoiceText ?? (live ? '该玩家本次未选择目标。' : '你本次未选择目标。') : '当前无需操作';
}
