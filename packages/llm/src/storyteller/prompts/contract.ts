import type {
  BluffsForm,
  ConfirmationForm,
  FreeformQuestion,
  GrimoireForm,
  InformationForm,
  JsonValue,
  PairInformationForm,
  QuestionForm,
  RegistrationOption,
  StorytellerQuestion,
} from '@ticktale/core';

type RecognitionForm = Extract<QuestionForm, { type: 'recognition' }>;

export interface AnswerContract {
  readonly instructions: string;
  readonly example: string;
}

function envelope(answer: unknown): string {
  return JSON.stringify({ answer });
}

function cloneJson<T extends JsonValue>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function registrationValue(option: RegistrationOption): Record<string, unknown> {
  return {
    ...(option.role === undefined ? {} : { role: option.role }),
    ...(option.team === undefined ? {} : { team: option.team }),
    ...(option.alignment === undefined ? {} : { alignment: option.alignment }),
  };
}

function pickNumber(value: JsonValue | undefined, min: number, max: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : min;
}

function pickBoolean(value: JsonValue | undefined): boolean {
  return typeof value === 'boolean' ? value : false;
}

function pickRole(value: JsonValue | undefined, roles: readonly string[]): string {
  return typeof value === 'string' && roles.includes(value) ? value : (roles[0] ?? '');
}

function playerContract(question: Extract<StorytellerQuestion, { type: 'choosePlayer' }>): AnswerContract {
  const seats = question.candidates.slice(0, question.count.min).map((candidate) => candidate.seat);
  const instruction = [
    `answer 必须是候选座位数组，长度 ${question.count.min}–${question.count.max}，座位不能重复，且只能取自 candidates。`,
    question.count.min === 0 ? '允许空数组 []。' : '不能返回空数组。',
    question.candidates.length === 0 ? '当前 candidates 为空。' : '',
  ].filter(Boolean).join(' ');
  return { instructions: instruction, example: envelope(seats) };
}

function alignmentContract(): AnswerContract {
  return {
    instructions: 'answer 必须是 "good" 或 "evil" 之一。',
    example: envelope('good'),
  };
}

function roleContract(question: Extract<StorytellerQuestion, { type: 'chooseRole' }>): AnswerContract {
  const id = question.candidates[0]?.id ?? null;
  return {
    instructions: 'answer 必须是 candidates 中某个角色的 id 字符串；不得使用题目之外的角色。',
    example: envelope(id),
  };
}

function registrationContract(question: Extract<StorytellerQuestion, { type: 'registerPlayer' }>): AnswerContract {
  const option = question.allowed[0];
  const instructions = option === undefined
    ? 'allowed 为空，表示插件不限制维度；answer 是只含 role/team/alignment 的对象，空对象也合法。'
    : 'answer 必须是对象，只能包含 role/team/alignment，并且必须是 allowed 中某一条的逐维子集；allowed 非空时不能返回空对象，也不能补上该条选项没有的维度。';
  return { instructions, example: envelope(option === undefined ? {} : registrationValue(option)) };
}

function informationContract(form: InformationForm): AnswerContract {
  const value = cloneJson(form.value);
  if (!form.editable || form.shape === 'none') {
    return {
      instructions: 'answer 必须完整返回 form.value，所有字段完全一致；不要只返回数字、布尔或角色 id。',
      example: envelope(value),
    };
  }
  switch (form.shape) {
    case 'number':
      return {
        instructions: `answer 必须以 form.value 为完整模板，除 ${form.field} 外所有字段保持不变；${form.field} 必须是 ${form.min}–${form.max} 的整数。不要只返回数字。`,
        example: envelope({ ...value, [form.field]: pickNumber(value[form.field], form.min, form.max) }),
      };
    case 'boolean':
      return {
        instructions: `answer 必须以 form.value 为完整模板，除 ${form.field} 外所有字段保持不变；${form.field} 必须是 true 或 false。不要只返回布尔值。`,
        example: envelope({ ...value, [form.field]: pickBoolean(value[form.field]) }),
      };
    case 'role':
      return {
        instructions: `answer 必须以 form.value 为完整模板，除 ${form.field} 外所有字段保持不变；${form.field} 必须是 form.roles 中的角色 id。不要只返回角色 id。`,
        example: envelope({ ...value, [form.field]: pickRole(value[form.field], form.roles) }),
      };
  }
}

function pairInformationContract(form: PairInformationForm): AnswerContract {
  const pair = form.pairs[0];
  const noneAllowed = form.allowNone && form.noneType !== undefined;
  const instructions = [
    'answer 必须是 {"type":"twoPlayersOneRole","players":[{"seat":a},{"seat":b}],"role":"<角色 id>"}。',
    '两个座位必须组成 form.pairs 中的一对（顺序不限），role 必须是该对 roles 中的 id，且两个座位不能相同。',
    noneAllowed ? `没有合适组合时可以返回 {"type":"${form.noneType}"}。` : '本题不允许“无人”答案。',
    pair === undefined ? '当前 pairs 为空，没有可用的标准答案。' : '',
  ].filter(Boolean).join(' ');
  if (pair === undefined) {
    if (!noneAllowed) {
      throw new Error('pairInformation question has no legal answer: pairs is empty and "none" is not allowed');
    }
    return { instructions, example: envelope({ type: form.noneType }) };
  }
  return {
    instructions,
    example: envelope({
      type: 'twoPlayersOneRole',
      players: [{ seat: pair.first }, { seat: pair.second }],
      role: pair.roles[0] ?? '',
    }),
  };
}

function bluffsContract(form: BluffsForm): AnswerContract {
  return {
    instructions: `answer 必须是 ${form.count} 个互不相同的角色 id 数组，每个 id 都来自 form.roles。`,
    example: envelope(form.roles.slice(0, form.count).map((role) => role.id)),
  };
}

function recognitionContract(_form: RecognitionForm): AnswerContract {
  return {
    instructions: 'answer 必须是字面量 true。不要返回 {"confirmed":true} 或其他对象。',
    example: envelope(true),
  };
}

function confirmationContract(_form: ConfirmationForm): AnswerContract {
  return {
    instructions: 'answer 必须是 {"confirmed":true}，不能包含其他字段。',
    example: envelope({ confirmed: true }),
  };
}

function grimoireContract(form: GrimoireForm): AnswerContract {
  if (!form.editable) {
    return {
      instructions: '本题不可编辑：answer 必须是 {"confirmed":true}，且不得包含 players 或其他字段。',
      example: envelope({ confirmed: true }),
    };
  }
  if (form.perceivedRoles.length === 0 && form.players.some((row) => row.role === 'drunk')) {
    throw new Error('grimoire question has no legal answer: a drunk seat requires at least one perceived role');
  }
  const players = form.players.map((row) => ({
    seat: row.seat,
    role: row.role,
    alignment: row.alignment,
    alive: row.alive,
    drunk: row.drunk,
    poisoned: row.poisoned,
    perceivedRole: row.role === 'drunk'
      ? (row.perceivedRole !== null && form.perceivedRoles.includes(row.perceivedRole)
          ? row.perceivedRole
          : (form.perceivedRoles[0] ?? null))
      : null,
    deadVoteAvailable: row.deadVoteAvailable,
  }));
  return {
    instructions: [
      'answer 必须是 {"confirmed":true,"players":[...]}。',
      'players 必须为题目给出的每个座位恰好提供一行，不能增删或重复。',
      '每行必须包含 seat、role、alignment、alive、drunk、poisoned、perceivedRole、deadVoteAvailable；role 来自 form.roles，alignment 为 good/evil，四个相关字段均为布尔值。',
      'perceivedRole 仅在 role 为 drunk 时取 form.perceivedRoles 中的 id，其余角色必须为 null。',
    ].join(' '),
    example: envelope({ confirmed: true, players }),
  };
}

function genericFreeformContract(question: FreeformQuestion<unknown>): AnswerContract {
  return {
    instructions: question.reference === undefined
      ? '本题没有 form。严格按 prompt 的要求返回一个 JSON 值；若返回对象，必须保持字段完整。'
      : '本题没有 form。严格按 prompt 的要求返回 JSON 值；reference 只是参考数据，不是答案模板，除非 prompt 明确要求按 reference 的形状构造。',
    example: envelope('<按 prompt 要求返回 JSON 值>'),
  };
}

function formContract(form: QuestionForm): AnswerContract {
  switch (form.type) {
    case 'information':
      return informationContract(form);
    case 'pairInformation':
      return pairInformationContract(form);
    case 'bluffs':
      return bluffsContract(form);
    case 'recognition':
      return recognitionContract(form);
    case 'confirmation':
      return confirmationContract(form);
    case 'grimoire':
      return grimoireContract(form);
    default:
      return assertNever(form);
  }
}

/** 生成当前问题的合法答案说明和完整 answer 信封示例。 */
export function renderAnswerContract(question: StorytellerQuestion): AnswerContract {
  switch (question.type) {
    case 'choosePlayer':
      return playerContract(question);
    case 'chooseAlignment':
      return alignmentContract();
    case 'chooseRole':
      return roleContract(question);
    case 'registerPlayer':
      return registrationContract(question);
    case 'freeform':
      return question.form === undefined ? genericFreeformContract(question) : formContract(question.form);
    default:
      return assertNever(question);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unsupported question type: ${String(value)}`);
}
