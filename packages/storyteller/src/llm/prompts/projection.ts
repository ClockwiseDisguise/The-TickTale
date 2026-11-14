import type {
  BluffsForm,
  ConfirmationForm,
  GrimoireForm,
  GrimoireSeat,
  InformationForm,
  JsonValue,
  PairInformationForm,
  PlayerRef,
  QuestionForm,
  RegistrationOption,
  Role,
  StorytellerQuestion,
} from '@ticktale/core';
import type { PromptScriptRole, StorytellerPromptContext } from './context.js';

type RecognitionForm = Extract<QuestionForm, { type: 'recognition' }>;

export interface ProjectedStorytellerInput {
  readonly context?: Readonly<Record<string, unknown>>;
  readonly question: Readonly<Record<string, unknown>>;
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
    value: cloneJson(form.value),
  };
  switch (form.shape) {
    case 'number':
      return { ...base, shape: 'number', field: form.field, min: form.min, max: form.max };
    case 'boolean':
      return { ...base, shape: 'boolean', field: form.field };
    case 'role':
      return { ...base, shape: 'role', field: form.field, roles: [...form.roles] };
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
    roles: form.roles.map((role) => ({ id: role.id, name: role.name, team: role.team })),
    count: form.count,
  };
}

function projectRecognition(form: RecognitionForm): Record<string, unknown> {
  return {
    type: 'recognition',
    audience: form.audience,
    demon: projectPlayer(form.demon),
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

function projectForm(form: QuestionForm): Record<string, unknown> {
  switch (form.type) {
    case 'information':
      return projectInformation(form);
    case 'pairInformation':
      return projectPairInformation(form);
    case 'bluffs':
      return projectBluffs(form);
    case 'recognition':
      return projectRecognition(form);
    case 'confirmation':
      return projectConfirmation(form);
    case 'grimoire':
      return projectGrimoire(form);
    default:
      return assertNever(form);
  }
}

function projectSource(question: StorytellerQuestion): Record<string, unknown> {
  return {
    ...(question.roleId === undefined ? {} : { roleId: question.roleId }),
    ...(question.actorSeat === undefined ? {} : { actorSeat: question.actorSeat }),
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
        candidates: question.candidates.map(projectPlayer),
        count: { min: question.count.min, max: question.count.max },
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

function projectScriptRole(role: PromptScriptRole): Record<string, unknown> {
  return {
    id: role.id,
    ...(role.name === undefined ? {} : { name: role.name }),
    ...(role.team === undefined ? {} : { team: role.team }),
  };
}

function projectContext(context?: StorytellerPromptContext): Record<string, unknown> | undefined {
  if (!context) return undefined;
  const data: Record<string, unknown> = {};
  if (context.phase !== undefined) data.phase = context.phase;
  if (context.night !== undefined) data.night = context.night;
  if (context.day !== undefined) data.day = context.day;
  if (context.players !== undefined) data.players = context.players.map(projectGrimoireSeat);
  if (context.scriptRoles !== undefined) data.scriptRoles = context.scriptRoles.map(projectScriptRole);
  if (context.publicFacts !== undefined) data.publicFacts = [...context.publicFacts];
  return Object.keys(data).length === 0 ? undefined : data;
}

/** 只投影题目和上下文的可序列化字段；schema、函数和未知字段不会进入提示词。 */
export function projectQuestion(
  question: StorytellerQuestion,
  context?: StorytellerPromptContext,
): ProjectedStorytellerInput {
  const projectedContext = projectContext(context);
  return {
    ...(projectedContext === undefined ? {} : { context: projectedContext }),
    question: projectQuestionBody(question),
  };
}

function assertNever(value: never): never {
  throw new Error(`Unsupported question form: ${String(value)}`);
}
