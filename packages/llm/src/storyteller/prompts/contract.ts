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
import { projectInformationMessage } from './information.js';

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
  if (question.atLeastOneOf?.length && !seats.some(seat => question.atLeastOneOf!.includes(seat))) seats[0] = question.atLeastOneOf[0]!;
  const lengths = question.count.allowedCounts?.join(' 或 ') ?? `${question.count.min}–${question.count.max}`;
  const instruction = [
    `answer 必须是候选座位数组，长度 ${lengths}，座位不能重复，且只能取自 candidates。`,
    question.count.min === 0 ? '允许空数组 []。' : '不能返回空数组。',
    question.atLeastOneOf ? '至少包含 atLeastOneOf 中的一名玩家。' : '',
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
  if (form.shape === 'choice') {
    const choice = form.choices[0];
    if (!choice) throw new Error('information choice question has no legal answer');
    return { instructions: 'answer 必须完整返回 form.choices 中某一个合法信息对象，所有字段与该选项完全一致。不得改写目标、角色、真假值或增加字段；form.value 是机制参考，不是可自由修改的答案模板。', example: envelope(projectInformationMessage(choice)) };
  }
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
  if (form.recipients) return {
    instructions: `answer 按 form.recipients 顺序为每名收件人提供一组角色，每组是 ${form.count} 个不同的 form.roles 中的角色 id 数组。`,
    example: envelope(form.recipients.map(() => form.roles.slice(0, form.count).map(role => role.id))),
  };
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
  if (question.textInput && question.roleId === 'langzhong') {
    return { instructions: 'answer 只填一个有意义的词语字符串。遵守题目中的真假要求，不加标点、空格、角色名或解释。',
      example: envelope('夜晚') };
  }
  return {
    instructions: question.reference === undefined
      ? '本题没有 form。严格按 prompt 的要求返回一个 JSON 值；若返回对象，必须保持字段完整。'
      : '本题没有 form。严格按 prompt 的要求返回 JSON 值；reference 只是参考数据，不是答案模板，除非 prompt 明确要求按 reference 的形状构造。',
    example: envelope('<按 prompt 要求返回 JSON 值>'),
  };
}

function formContract(form: QuestionForm): AnswerContract {
  switch (form.type) {
    case 'abilitySet':
      return { instructions: 'answer 是完整的能力 id 数组，只能从 allowedRoleIds 选择，不要重复。返回 selected 保持不变，返回空数组清空。',
        example: envelope([...form.selected]) };
    case 'information':
      return informationContract(form);
    case 'pairInformation':
      return pairInformationContract(form);
    case 'playerRole':
      return { instructions: 'answer 是包含 seats 和 role 的对象。seats 为只含一个候选座号的数组，role 为一个候选角色 id。',
        example: envelope({ seats: [form.candidates[0]!.seat], role: form.roles[0]!.id }) };
    case 'bluffs':
      return bluffsContract(form);
    case 'recognition':
      return recognitionContract(form);
    case 'confirmation':
      return confirmationContract(form);
    case 'grimoire':
      return grimoireContract(form);
    case 'dreamerInformation': {
      const pair = form.pairs.find(pair => form.goodRoles.includes(pair.goodRole) && form.evilRoles.includes(pair.evilRole));
      if (!pair) throw new Error('dreamerInformation question has no legal role pair');
      return { instructions: 'answer 必须是 {"type":"dreamerRoles","player":{"seat":目标座位},"goodRole":"善良角色id","evilRole":"邪恶角色id"}。player.seat 必须等于 form.targetSeat，两个角色必须组成 form.pairs 的一对；不能自行拼接两个独立候选或加入其他字段。',
        example: envelope({ type: 'dreamerRoles', player: { seat: form.targetSeat }, goodRole: pair.goodRole, evilRole: pair.evilRole }) };
    }
    case 'savantInformation': {
      const policy = form.truthPolicy === 'oneTrue' ? '两条命题必须恰好一真一假，truths 中恰好一个 true。'
        : form.truthPolicy === 'bothFalse' ? '两条命题都必须错误，truths 必须是 [false,false]。' : '两条命题真假组合不限，truths 仍须如实标注。';
      return { instructions: `answer 必须是 {"type":"savantStatements","statements":["第一条命题","第二条命题"],"truths":[布尔值,布尔值]}。两条 statements 均须非空且依据说书上下文构造。${policy} truths 仅供服务端私密校验，绝不能把真假标签或说明写入发给玩家的 statements。不要向玩家揭示哪条为真。`,
        example: envelope({ type: 'savantStatements', statements: ['第一条命题', '第二条命题'], truths: form.truthPolicy === 'bothFalse' ? [false, false] : [true, false] }) };
    }
    case 'artistInformation': {
      const selected = form.answers[0];
      if (!selected) throw new Error('artistInformation question has no legal answer');
      return { instructions: 'answer 必须是 {"type":"artistAnswer","question":"原问题","answer":"yes/no/unknown之一"}。question 必须逐字等于 form.question，answer 必须来自 form.answers；不要改写问题或增加解释、其他字段。', example: envelope({ type: 'artistAnswer', question: form.question, answer: selected }) };
    }
    case 'madness':
      return { instructions: 'answer 必须是 {"execute":true} 或 {"execute":false}，仅裁定是否因本次疯狂证据处决指定玩家。不能包含其他字段，也不要向玩家转述说书人的私密证据、角色或裁定理由。', example: envelope({ execute: false }) };
    case 'booleanRuling':
      return { instructions: 'answer 必须是字面量 true 或 false，分别对应 form.yesLabel 与 form.noLabel。不要返回对象、标签文字或额外解释。', example: envelope(false) };
    case 'subjectiveInformation': {
      const reference = form.defaultReference ?? form.references[0];
      if (!reference) throw new Error('subjective information has no legal reference');
      const equal = (value: unknown) => JSON.stringify(value) === JSON.stringify(reference);
      const message = (form.messages ?? form.references).find(candidate => form.policy === 'truthful' ? equal(candidate) : form.policy === 'false' ? !equal(candidate) : true);
      if (!message) throw new Error('subjective information has no legal delivered message');
      return { instructions: 'answer 必须是 {"reference":完整信息对象,"message":完整信息对象}。reference 必须来自 form.references；message 必须来自 form.messages（缺省为 form.references）。policy=truthful 时两者必须相同；false 时必须不同；unrestricted 时允许相同。参考是本次规则核定，不能照搬未核定建议；只提交一次，不追加解释。',
        example: envelope({ reference: projectInformationMessage(reference), message: projectInformationMessage(message) }) };
    }
    case 'fishermanAdvice':
      return { instructions: `answer 必须是 {"type":"fishermanAdvice","advice":"非空行动建议","helpsTeamWin":true或false}。advice 不超过 ${form.maxLength} 字；helpsTeamWin 为说书人的私密判断，helpful 时必须 true，unhelpful 时必须 false，unrestricted 时均可。建议必须面向当前 ${form.alignment} 阵营，不把私密规则依据写入建议。`,
        example: envelope({ type: 'fishermanAdvice', advice: '先听取各方发言，再决定如何支持你的阵营。', helpsTeamWin: form.truthPolicy !== 'unhelpful' }) };
    case 'roleListInformation':
      return { instructions: `answer 必须是 {"type":"${form.value.type}","roles":["角色id"]}。角色只能来自 allowedRoleIds，不能重复；数量须在 ${form.minCount} 到 ${form.maxCount} 之间，0 表示允许空列表。只返回本次实际告知的角色列表。`,
        example: envelope({ type: form.value.type, roles: form.value.roles.slice(0, form.maxCount) }) };
    case 'informationPlan': {
      const option = form.plan.options.find(option => option.id === form.plan.defaultOptionId) ?? form.plan.options[0];
      if (!option) throw new Error('information plan has no legal option');
      const variant = form.plan.defaultVariantByOption[option.id] ?? option.registrationVariantIds[0];
      return { instructions: 'answer 必须是 {"planId":"本计划id","revision":本版本数字,"optionId":"所选选项id","registrationVariantId":"该选项的登记依据id"}。只能使用 form.plan 中的 id 与版本；registrationVariantId 仅在选项有依据时填写，必须属于该选项。不要返回 message 或自编身份；参考登记依据是本次查询的私密裁量，不改变真实身份。',
        example: envelope({ planId: form.plan.id, revision: form.plan.revision, optionId: option.id, ...(variant ? { registrationVariantId: variant } : {}) }) };
    }
    case 'informationPlanFilter':
      return { instructions: 'answer 必须是 {"planId":"本计划id","revision":本版本数字,"queryId":"本查询id","candidateIndex":所选候选从0开始的索引}。只收窄私密候选草稿，尚未写入登记或发送信息；随后仍需选择最终信息并确认发送。',
        example: envelope({ planId: form.planId, revision: form.revision, queryId: form.queryId, candidateIndex: 0 }) };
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
