import { createHash } from 'node:crypto';
import type {
  BluffsForm,
  ConfirmationForm,
  GrimoireForm,
  GrimoireSeat,
  InformationForm,
  InformationPlan,
  JsonValue,
  PairInformationForm,
  PlayerRef,
  QuestionForm,
  RegistrationOption,
  RegistrationQuery,
  Role,
  StorytellerQuestion,
} from '@ticktale/core';
import { projectPromptContext, type StorytellerPromptContext } from './context.js';
import { projectInformationMessage } from './information.js';

type RecognitionForm = Extract<QuestionForm, { type: 'recognition' }>;

export interface ProjectedStorytellerInput {
  readonly context?: Readonly<Record<string, unknown>>;
  readonly question: Readonly<Record<string, unknown>>;
}

/** Rank explicit candidate identities so neither engine insertion order nor previous renders affect the view. */
export function questionForDisplay(question: StorytellerQuestion, context?: StorytellerPromptContext): StorytellerQuestion {
  const seed = JSON.stringify([context?.gameId, context?.day, question.roleId, context?.decisionId ?? context?.history?.coverage.lastSeq,
    question.type, question.actorSeat, question.registrationQuery?.actionId, question.prompt]);
  function ordered<T>(candidates: readonly T[], id: (candidate: T) => string | number): T[] {
    return candidates.map(candidate => ({ candidate, rank: createHash('sha256').update(JSON.stringify([seed, id(candidate)])).digest() }))
      .sort((a, b) => a.rank.compare(b.rank)).map(row => row.candidate);
  }
  if (question.type === 'choosePlayer') return { ...question, candidates: ordered(question.candidates, player => player.seat) };
  if (question.type === 'chooseRole') return { ...question, candidates: ordered(question.candidates, role => role.id) };
  if (question.type === 'freeform' && question.form?.type === 'bluffs') {
    return { ...question, form: { ...question.form, roles: ordered(question.form.roles, role => role.id) } };
  }
  return question;
}

function cloneJson<T extends JsonValue>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function projectPlayer(player: PlayerRef): { readonly seat: number; readonly alive: boolean } {
  return { seat: player.seat, alive: player.alive };
}

function projectRole(role: Role): { readonly id: string; readonly name: string; readonly team: Role['team'] } {
  return { id: role.id, name: role.name, team: role.team };
}

function projectRegistrationOption(option: RegistrationOption): Record<string, unknown> {
  return {
    ...(option.role === undefined ? {} : { role: option.role }),
    ...(option.team === undefined ? {} : { team: option.team }),
    ...(option.alignment === undefined ? {} : { alignment: option.alignment }),
  };
}

function projectGrimoireSeat(seat: GrimoireSeat): Record<string, unknown> {
  return {
    seat: seat.seat,
    role: seat.role,
    alignment: seat.alignment,
    alive: seat.alive,
    drunk: seat.drunk,
    poisoned: seat.poisoned,
    perceivedRole: seat.perceivedRole,
    deadVoteAvailable: seat.deadVoteAvailable,
  };
}

function projectInformation(form: InformationForm): Record<string, unknown> {
  const base = {
    type: 'information',
    editable: form.editable,
    targets: [...form.targets],
    value: form.shape === 'choice' ? projectInformationMessage(form.value) : cloneJson(form.value),
  };
  switch (form.shape) {
    case 'number':
      return { ...base, shape: 'number', field: form.field, min: form.min, max: form.max };
    case 'boolean':
      return { ...base, shape: 'boolean', field: form.field };
    case 'role':
      return { ...base, shape: 'role', field: form.field, roles: [...form.roles] };
    case 'choice':
      return { ...base, shape: 'choice', choices: form.choices.map(projectInformationMessage) };
    case 'none':
      return { ...base, shape: 'none' };
  }
}

function projectPairInformation(form: PairInformationForm): Record<string, unknown> {
  return {
    type: 'pairInformation',
    pairs: form.pairs.map((pair) => ({ first: pair.first, second: pair.second, roles: [...pair.roles] })),
    allowNone: form.allowNone,
    ...(form.noneType === undefined ? {} : { noneType: form.noneType }),
  };
}

function projectBluffs(form: BluffsForm): Record<string, unknown> {
  return {
    type: 'bluffs',
    ...(form.recipients && { recipients: form.recipients }),
    roles: form.roles.map((role) => ({ id: role.id, name: role.name, team: role.team })),
    count: form.count,
  };
}

function projectRecognition(form: RecognitionForm): Record<string, unknown> {
  return {
    type: 'recognition',
    audience: form.audience,
    ...(form.demon ? { demon: projectPlayer(form.demon) } : {}),
    ...(form.demons ? { demons: form.demons.map(projectPlayer) } : {}),
    minions: form.minions.map(projectPlayer),
  };
}

function projectConfirmation(_form: ConfirmationForm): Record<string, unknown> {
  return { type: 'confirmation' };
}

function projectGrimoire(form: GrimoireForm): Record<string, unknown> {
  return {
    type: 'grimoire',
    editable: form.editable,
    players: form.players.map(projectGrimoireSeat),
    roles: [...form.roles],
    perceivedRoles: [...form.perceivedRoles],
  };
}

/** 大型首夜裁决会给每对座位重复列出同一批角色。只合并登记依据和默认值均相同的选项。 */
function projectInformationPlan(plan: InformationPlan) {
  const optionIdPrefix = plan.id + ':';
  const defaultVariantByOption = { ...plan.defaultVariantByOption };
  const options = [];
  const groups = new Map<string, {
    role: string; registrationVariantIds: string[]; defaultVariantId?: string;
    pairs: [number, number, string][];
  }>();
  for (const option of plan.options) {
    const { id, registrationVariantIds } = option;
    const message = projectInformationMessage(option.message);
    if (plan.options.length < 64 || message.type !== 'twoPlayersOneRole' || !id.startsWith(optionIdPrefix)) {
      options.push({ id, message, registrationVariantIds: [...registrationVariantIds] });
      continue;
    }
    const defaultVariantId = defaultVariantByOption[id];
    const key = JSON.stringify([message.role, registrationVariantIds, defaultVariantId]);
    let group = groups.get(key);
    if (!group) {
      group = { role: message.role, registrationVariantIds: [...registrationVariantIds],
        ...(defaultVariantId === undefined ? {} : { defaultVariantId }), pairs: [] };
      groups.set(key, group);
    }
    group.pairs.push([message.players[0].seat, message.players[1].seat, id.slice(optionIdPrefix.length)]);
    delete defaultVariantByOption[id];
  }
  return {
    id: plan.id, revision: plan.revision, actionId: plan.actionId, options, defaultVariantByOption,
    ...(plan.defaultOptionId ? { defaultOptionId: plan.defaultOptionId } : {}),
    ...(groups.size ? {
      pairFormat: 'pairGroups 与 options 均可选。每组代表 twoPlayersOneRole，pairs 每行是 [座号,座号,选项后缀]。回答的完整 optionId 为 optionIdPrefix 拼接后缀，登记依据仅限所在组。',
      optionIdPrefix, pairGroups: [...groups.values()],
    } : {}),
  };
}

function projectForm(form: QuestionForm): Record<string, unknown> {
  switch (form.type) {
    case 'abilitySet':
      return { type: form.type, allowedRoleIds: [...form.allowedRoleIds], selected: [...form.selected] };
    case 'information':
      return projectInformation(form);
    case 'pairInformation':
      return projectPairInformation(form);
    case 'playerRole':
      return { type: form.type, candidates: form.candidates.map(projectPlayer),
        roles: form.roles.map(({ id, name, team }) => ({ id, name, team })) };
    case 'bluffs':
      return projectBluffs(form);
    case 'recognition':
      return projectRecognition(form);
    case 'confirmation':
      return projectConfirmation(form);
    case 'grimoire':
      return projectGrimoire(form);
    case 'dreamerInformation':
      return { type: form.type, targetSeat: form.targetSeat, goodRoles: [...form.goodRoles], evilRoles: [...form.evilRoles], pairs: form.pairs.map(pair => ({ goodRole: pair.goodRole, evilRole: pair.evilRole })) };
    case 'savantInformation':
      return { type: form.type, truthPolicy: form.truthPolicy };
    case 'artistInformation':
      return { type: form.type, question: form.question, answers: [...form.answers] };
    case 'madness':
      return { type: form.type, player: projectPlayer(form.player), evidence: form.evidence, ...(form.role === undefined ? {} : { role: form.role }) };
    case 'booleanRuling':
      return { type: form.type, yesLabel: form.yesLabel, noLabel: form.noLabel };
    case 'subjectiveInformation':
      return { type: form.type, references: form.references.map(projectInformationMessage), policy: form.policy,
        ...(form.messages ? { messages: form.messages.map(projectInformationMessage) } : {}),
        ...(form.defaultReference ? { defaultReference: projectInformationMessage(form.defaultReference) } : {}) };
    case 'fishermanAdvice':
      return { type: form.type, alignment: form.alignment, truthPolicy: form.truthPolicy, maxLength: form.maxLength };
    case 'roleListInformation':
      return { type: form.type, allowedRoleIds: [...form.allowedRoleIds], minCount: form.minCount, maxCount: form.maxCount, value: projectInformationMessage(form.value) };
    case 'informationPlan':
      return { type: form.type, plan: projectInformationPlan(form.plan),
        registrationVariants: form.registrationVariants.map(variant => ({ id: variant.id, changes: variant.changes.map(change => ({
          ...(change.queryId ? { queryId: change.queryId } : {}), ...(change.purpose ? { purpose: change.purpose } : {}),
          targetSeat: change.targetSeat, reading: change.reading, role: change.role, team: change.team, alignment: change.alignment })) })) };
    case 'informationPlanFilter':
      return { type: form.type, planId: form.planId, revision: form.revision, queryId: form.queryId, targetSeat: form.targetSeat, reading: form.reading,
        candidates: form.candidates.map(candidate => ({ seat: candidate.seat, role: candidate.role, team: candidate.team, alignment: candidate.alignment })) };
    default:
      return assertNever(form);
  }
}

function projectSource(question: StorytellerQuestion): Record<string, unknown> {
  const purpose = question.registrationQuery?.purpose;
  return {
    ...(question.roleId === undefined ? {} : { roleId: question.roleId }),
    ...(question.actorSeat === undefined ? {} : { actorSeat: question.actorSeat }),
    ...(question.registrationQuery === undefined ? {} : {registrationQuery: projectRegistrationQuery(question.registrationQuery)}),
    ...(purpose === undefined ? {} : {registrationConsequence: REGISTRATION_CONSEQUENCES[purpose]}),
  };
}

const REGISTRATION_CONSEQUENCES: Record<NonNullable<RegistrationQuery['purpose']>, string> = {
  demonKillerInformation: '恶魔击杀后信息的登记',
  demonAmongTwo: '占卜师读取两名目标中是否有登记为恶魔者，结合干扰项形成本次信息。',
  slayerShot: '猎手对目标的公开射击，恶魔登记可能影响命中结算；具体效果由引擎结合能力状态决定。',
  firstNightInformation: '影响首夜角色信息的候选、配对或最终告知。',
  evilPairCount: '影响邪恶相邻配对数量的参考信息。',
  evilNeighborCount: '影响查询者存活邻座中的邪恶数量参考信息。',
  nominationTrigger: '可能影响提名触发条件和后续公开结算。',
  executedRole: '影响向查验者告知的被处决者身份。',
  selectedRole: '影响向查验者告知的所选目标身份。',
  teamGuess: '影响公开角色类型猜测是否命中；按当前角色类型登记，包含已死亡玩家，阵营善恶不替代爪牙或恶魔类型。',
  balloonistPrevious: '确定气球驾驶员上次告知玩家的当前角色类型，作为本次比较基准。',
  balloonistCandidate: '确定本次候选玩家的角色类型，与上次告知玩家的登记分别裁定。',
};

function projectRegistrationQuery(query: RegistrationQuery): Record<string, unknown> {
  return {
    askerSeat: query.askerSeat,
    targetSeat: query.targetSeat,
    reading: query.reading,
    ...(query.abilityRole === undefined ? {} : {abilityRole: query.abilityRole}),
    ...(query.abilityInstanceId === undefined ? {} : {abilityInstanceId: query.abilityInstanceId}),
    ...(query.abilityMode === undefined ? {} : {abilityMode: query.abilityMode}),
    ...(query.actionId === undefined ? {} : {actionId: query.actionId}),
    ...(query.actionKey === undefined ? {} : {actionKey: query.actionKey}),
    ...(query.purpose === undefined ? {} : {purpose: query.purpose}),
  };
}

function projectQuestionBody(question: StorytellerQuestion): Record<string, unknown> {
  const source = projectSource(question);
  switch (question.type) {
    case 'choosePlayer':
      return {
        type: 'choosePlayer',
        prompt: question.prompt,
        ...source,
        ...(question.atLeastOneOf && { atLeastOneOf: question.atLeastOneOf }),
        candidates: question.candidates.map(projectPlayer),
        count: { min: question.count.min, max: question.count.max,
          ...(question.count.allowedCounts && { allowedCounts: [...question.count.allowedCounts] }) },
      };
    case 'chooseAlignment':
      return { type: 'chooseAlignment', prompt: question.prompt, ...source };
    case 'chooseRole':
      return {
        type: 'chooseRole',
        prompt: question.prompt,
        ...source,
        candidates: question.candidates.map(projectRole),
      };
    case 'registerPlayer':
      return {
        type: 'registerPlayer',
        prompt: question.prompt,
        ...source,
        player: projectPlayer(question.player),
        allowed: question.allowed.map(projectRegistrationOption),
      };
    case 'freeform':
      return {
        type: 'freeform',
        prompt: question.prompt,
        ...source,
        ...(question.form === undefined ? {} : { form: projectForm(question.form) }),
        ...(question.reference === undefined ? {} : { reference: cloneJson(question.reference) }),
      };
  }
}

/** 只投影题目和上下文的可序列化字段；schema、函数和未知字段不会进入提示词。 */
export function projectQuestion(
  question: StorytellerQuestion,
  context?: StorytellerPromptContext,
): ProjectedStorytellerInput {
  return projectPresentedQuestion(questionForDisplay(question, context), context);
}

export function projectPresentedQuestion(question: StorytellerQuestion, context?: StorytellerPromptContext): ProjectedStorytellerInput {
  // Immediate rulings cannot draw on previous speech, private roles or the game balance.
  const projectedContext = projectPromptContext(context && question.type === 'freeform' && question.form?.type === 'madness' && question.form.immediate
    ? { phase: context.phase, day: context.day, night: context.night, ruleKnowledge: context.ruleKnowledge }
    : context);
  return {
    ...(projectedContext === undefined ? {} : { context: projectedContext }),
    question: projectQuestionBody(question),
  };
}

function assertNever(value: never): never {
  throw new Error(`Unsupported question form: ${String(value)}`);
}
