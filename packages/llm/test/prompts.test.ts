import { describe, expect, it } from 'vitest';
import type {
  BluffsForm,
  FreeformQuestion,
  GrimoireForm,
  InformationForm,
  PairInformationForm,
  QuestionForm,
  StorytellerQuestion,
} from '@ticktale/core';
import {
  buildStorytellerPrompt,
  buildStorytellerRepairPrompt,
  MAX_REPAIR_ERROR_CHARS,
  MAX_REPAIR_PREVIOUS_CHARS,
  parseAnswerEnvelope,
  parseStorytellerResponse,
  projectQuestion,
  renderAnswerContract,
  STORYTELLER_PROMPT_VERSION,
  STORYTELLER_SYSTEM_PROMPT,
  StorytellerResponseError,
} from '../src/index.js';

const answerSchema = { parse: (value: unknown) => value };

it('explains the queried consequence without changing the allowed registration choices', () => {
  const base = {type: 'registerPlayer' as const, prompt: '登记', player: {seat: 3, alive: true}, allowed: [{role: 'imp'}]};
  const query = {askerSeat: 2, targetSeat: 3, reading: 'role' as const};
  const divination = projectQuestion({...base, registrationQuery: {...query, purpose: 'demonAmongTwo'}});
  const shot = projectQuestion({...base, registrationQuery: {...query, purpose: 'slayerShot'}});
  expect(divination.question.registrationConsequence).toContain('两名目标');
  expect(shot.question.registrationConsequence).toContain('射击');
  expect(shot.question.allowed).toEqual([{role: 'imp'}]);
});

it('bounds the full normal and repair prompt while keeping the question contract intact', () => {
  const question: StorytellerQuestion = {type: 'chooseAlignment', prompt: '保持当前题'};
  const context = { publicFacts: Array.from({length: 300}, (_, i) => `${i} ${'很长的公开记录'.repeat(200)}`) };
  const prompt = buildStorytellerPrompt(question, context);
  expect(prompt.messages.reduce((sum, message) => sum + message.content.length, 0)).toBeLessThanOrEqual(64_000);
  expect(prompt.messages[1]!.content).toContain('保持当前题');
  expect(prompt.messages[1]!.content).toContain('good');
  expect(prompt.messages[1]!.content).toContain('omitted');
  const repair = buildStorytellerRepairPrompt(question, {previous: 'x'.repeat(9000), error: 'x'.repeat(9000)}, context);
  expect(repair.messages.reduce((sum, message) => sum + message.content.length, 0)).toBeLessThanOrEqual(64_000);
  expect(repair.messages[1]!.content).toBe(prompt.messages[1]!.content);
});

it('projects registration source on the main question and role follow-up with a field whitelist', () => {
  const query = {askerSeat: 2, abilityRole: 'fortuneteller', abilityInstanceId: 'seat2:ft', abilityMode: 'simulated' as const,
    actionId: 'game:a1', actionKey: 'divination', purpose: 'demonAmongTwo' as const, targetSeat: 3, reading: 'role' as const};
  for (const question of [
    {type: 'registerPlayer', prompt: '登记', player: {seat: 3, alive: true}, allowed: [{role: 'imp'}]},
    {type: 'chooseRole', prompt: '角色追问', candidates: [{id: 'imp', name: '小恶魔', team: 'demon'}]},
  ] as const) {
    const projected = projectQuestion({...question, actorSeat: 3, roleId: 'recluse', registrationQuery: {
      ...query, secretUnknown: 'must be stripped',
    }} as unknown as StorytellerQuestion);
    expect(projected.question).toMatchObject({actorSeat: 3, roleId: 'recluse', registrationQuery: query});
    expect(projected.question.registrationQuery).toEqual(query);
  }
});

function freeform(
  form?: QuestionForm,
  reference?: FreeformQuestion<unknown>['reference'],
): StorytellerQuestion {
  return {
    type: 'freeform',
    prompt: '测试决策',
    ...(form === undefined ? {} : { form }),
    ...(reference === undefined ? {} : { reference }),
    schema: answerSchema,
  };
}

function answerOf(contract: { readonly example: string }): unknown {
  return parseStorytellerResponse(contract.example);
}

function promptText(prompt: { readonly messages: readonly { readonly content: string }[] }): string {
  return prompt.messages.map((message) => message.content).join('\n\n');
}

function expectReason(run: () => unknown, reason: StorytellerResponseError['reason']): void {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(StorytellerResponseError);
    expect((error as StorytellerResponseError).reason).toBe(reason);
    return;
  }
  throw new Error('expected the parser to throw');
}

function hasLoneSurrogate(text: string): boolean {
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code >= 0xd800 && code <= 0xdfff) return true;
  }
  return false;
}

const fixedInfo: InformationForm = {
  type: 'information',
  editable: false,
  targets: [1],
  value: { type: 'evilNeighborCount', count: 1 },
  shape: 'none',
};

const numberInfo: InformationForm = {
  type: 'information',
  editable: true,
  targets: [1],
  value: { type: 'evilNeighborCount', count: 1 },
  shape: 'number',
  field: 'count',
  min: 0,
  max: 2,
};

const booleanInfo: InformationForm = {
  type: 'information',
  editable: true,
  targets: [1],
  value: { type: 'demonAmongTwo', players: [{ seat: 1 }, { seat: 2 }], yes: false },
  shape: 'boolean',
  field: 'yes',
};

const roleInfo: InformationForm = {
  type: 'information',
  editable: true,
  targets: [1],
  value: { type: 'playerRole', player: { seat: 1 }, role: 'baron' },
  shape: 'role',
  field: 'role',
  roles: ['imp', 'baron'],
};

const pairForm: PairInformationForm = {
  type: 'pairInformation',
  pairs: [{ first: 1, second: 2, roles: ['washerwoman', 'librarian'] }],
  allowNone: false,
};

const noneForm: PairInformationForm = {
  type: 'pairInformation',
  pairs: [],
  allowNone: true,
  noneType: 'noTownsfolk',
};

const bluffsForm: BluffsForm = {
  type: 'bluffs',
  roles: [
    { id: 'washerwoman', name: '洗衣妇', team: 'townsfolk' },
    { id: 'librarian', name: '图书管理员', team: 'townsfolk' },
    { id: 'investigator', name: '调查员', team: 'townsfolk' },
  ],
  count: 3,
};

const recognitionForm: QuestionForm = {
  type: 'recognition',
  audience: 'minions',
  demon: { seat: 1, alive: true },
  minions: [{ seat: 2, alive: true }],
};

const confirmationForm: QuestionForm = { type: 'confirmation' };

const grimoireForm: GrimoireForm = {
  type: 'grimoire',
  editable: true,
  players: [
    {
      seat: 1,
      role: 'drunk',
      alignment: 'good',
      alive: true,
      drunk: true,
      poisoned: false,
      perceivedRole: null,
      deadVoteAvailable: true,
    },
    {
      seat: 2,
      role: 'imp',
      alignment: 'evil',
      alive: true,
      drunk: false,
      poisoned: false,
      perceivedRole: null,
      deadVoteAvailable: true,
    },
  ],
  roles: ['drunk', 'imp'],
  perceivedRoles: ['washerwoman'],
};

const allForms: readonly QuestionForm[] = [
  fixedInfo,
  numberInfo,
  pairForm,
  bluffsForm,
  recognitionForm,
  confirmationForm,
  grimoireForm,
];

describe('storyteller prompt projection', () => {
  it('projects typed questions without schemas or mutation', () => {
    const question: StorytellerQuestion = {
      type: 'choosePlayer',
      prompt: '选择一名玩家',
      roleId: 'imp',
      actorSeat: 1,
      candidates: [{ seat: 1, alive: true }, { seat: 2, alive: false }],
      count: { min: 1, max: 1 },
    };
    const before = JSON.stringify(question);

    const projected = projectQuestion(question);
    expect(JSON.stringify(projected)).not.toContain('schema');
    expect(JSON.stringify(question)).toBe(before);
    expect(projected.context).toBeUndefined();
    expect(projected.question).toMatchObject({
      type: 'choosePlayer',
      prompt: '选择一名玩家',
      roleId: 'imp',
      actorSeat: 1,
      candidates: [{ seat: 1, alive: true }, { seat: 2, alive: false }],
      count: { min: 1, max: 1 },
    });
  });

  it('keeps freeform references but never serializes the schema', () => {
    const reference = { reason: 'malady', truth: { type: 'evilNeighborCount', count: 1 } };
    const before = JSON.stringify(reference);

    const projected = projectQuestion(freeform(undefined, reference));
    expect(JSON.stringify(projected)).not.toContain('schema');
    expect(projected.question.reference).toEqual(reference);
    expect(projected.question.reference).not.toBe(reference);
    expect(JSON.stringify(reference)).toBe(before);
  });

  it('whitelists every supported form', () => {
    for (const form of allForms) {
      const projected = projectQuestion(freeform(form));
      expect(projected.question.form).toMatchObject({ type: form.type });
      expect(JSON.stringify(projected)).not.toContain('schema');
    }
  });

  it('projects optional context through the same whitelist', () => {
    const projected = projectQuestion(freeform(), {
      phase: 'night',
      night: 2,
      players: [{
        seat: 1,
        role: 'imp',
        alignment: 'evil',
        alive: true,
        drunk: false,
        poisoned: false,
        perceivedRole: null,
        deadVoteAvailable: true,
      }],
      scriptRoles: [{ id: 'imp', name: '小恶魔', team: 'demon' }],
      publicFacts: ['2 号玩家被处决'],
    });
    expect(projected.context).toMatchObject({
      phase: 'night',
      night: 2,
      publicFacts: ['2 号玩家被处决'],
    });
    expect(projected.context?.players).toEqual([{
      seat: 1,
      role: 'imp',
      alignment: 'evil',
      alive: true,
      drunk: false,
      poisoned: false,
      perceivedRole: null,
      deadVoteAvailable: true,
    }]);
  });
});

describe('storyteller answer contracts', () => {
  it('renders typed contracts with executable envelopes', () => {
    const player: StorytellerQuestion = {
      type: 'choosePlayer',
      prompt: '选择一名玩家',
      candidates: [{ seat: 2, alive: true }, { seat: 3, alive: true }],
      count: { min: 1, max: 1 },
    };
    expect(answerOf(renderAnswerContract(player))).toEqual([2]);

    const optionalPlayer: StorytellerQuestion = {
      ...player,
      count: { min: 0, max: 1 },
    };
    expect(answerOf(renderAnswerContract(optionalPlayer))).toEqual([]);

    expect(answerOf(renderAnswerContract({ type: 'chooseAlignment', prompt: '阵营' }))).toBe('good');

    const role: StorytellerQuestion = {
      type: 'chooseRole',
      prompt: '角色',
      candidates: [{ id: 'imp', name: '小恶魔', team: 'demon' }],
    };
    expect(answerOf(renderAnswerContract(role))).toBe('imp');

    const registration: StorytellerQuestion = {
      type: 'registerPlayer',
      prompt: '登记',
      player: { seat: 1, alive: true },
      allowed: [
        { role: 'spy', team: 'minion', alignment: 'evil' },
        { role: 'washerwoman', team: 'townsfolk', alignment: 'good' },
      ],
    };
    expect(answerOf(renderAnswerContract(registration))).toEqual({
      role: 'spy',
      team: 'minion',
      alignment: 'evil',
    });

    const unrestricted: StorytellerQuestion = {
      type: 'registerPlayer',
      prompt: '登记',
      player: { seat: 1, alive: true },
      allowed: [],
    };
    expect(answerOf(renderAnswerContract(unrestricted))).toEqual({});
  });

  it('renders information contracts with the full value and editable field', () => {
    expect(answerOf(renderAnswerContract(freeform(fixedInfo)))).toEqual({
      type: 'evilNeighborCount',
      count: 1,
    });

    const number = renderAnswerContract(freeform(numberInfo));
    expect(number.instructions).toContain('不要只返回数字');
    expect(answerOf(number)).toEqual({ type: 'evilNeighborCount', count: 1 });

    const boolean = renderAnswerContract(freeform(booleanInfo));
    expect(boolean.instructions).toContain('不要只返回布尔值');
    expect(answerOf(boolean)).toEqual({
      type: 'demonAmongTwo',
      players: [{ seat: 1 }, { seat: 2 }],
      yes: false,
    });

    const role = renderAnswerContract(freeform(roleInfo));
    expect(role.instructions).toContain('不要只返回角色 id');
    expect(answerOf(role)).toEqual({
      type: 'playerRole',
      player: { seat: 1 },
      role: 'baron',
    });
  });

  it('renders pair, bluff, recognition and confirmation contracts', () => {
    expect(answerOf(renderAnswerContract(freeform(pairForm)))).toEqual({
      type: 'twoPlayersOneRole',
      players: [{ seat: 1 }, { seat: 2 }],
      role: 'washerwoman',
    });

    const none = renderAnswerContract(freeform(noneForm));
    expect(none.instructions).toContain('noTownsfolk');
    expect(answerOf(none)).toEqual({ type: 'noTownsfolk' });

    expect(answerOf(renderAnswerContract(freeform(bluffsForm)))).toEqual([
      'washerwoman',
      'librarian',
      'investigator',
    ]);

    const recognition = renderAnswerContract(freeform(recognitionForm));
    expect(recognition.instructions).toContain('true');
    expect(answerOf(recognition)).toBe(true);

    expect(answerOf(renderAnswerContract(freeform(confirmationForm)))).toEqual({ confirmed: true });
  });

  it('renders locked and editable grimoire contracts', () => {
    const locked = { ...grimoireForm, editable: false };
    const lockedContract = renderAnswerContract(freeform(locked));
    expect(lockedContract.instructions).toContain('不得包含 players');
    expect(answerOf(lockedContract)).toEqual({ confirmed: true });

    const editable = renderAnswerContract(freeform(grimoireForm));
    expect(answerOf(editable)).toEqual({
      confirmed: true,
      players: [
        {
          seat: 1,
          role: 'drunk',
          alignment: 'good',
          alive: true,
          drunk: true,
          poisoned: false,
          perceivedRole: 'washerwoman',
          deadVoteAvailable: true,
        },
        {
          seat: 2,
          role: 'imp',
          alignment: 'evil',
          alive: true,
          drunk: false,
          poisoned: false,
          perceivedRole: null,
          deadVoteAvailable: true,
        },
      ],
    });
  });

  it('rejects unsatisfiable forms instead of rendering an illegal example', () => {
    expect(() => renderAnswerContract(freeform({ ...pairForm, pairs: [], allowNone: false })))
      .toThrow(/no legal answer/);
    expect(() => renderAnswerContract(freeform({ ...pairForm, pairs: [], allowNone: true, noneType: undefined })))
      .toThrow(/no legal answer/);

    const noDrunkSeats: GrimoireForm = {
      ...grimoireForm,
      players: grimoireForm.players.filter((row) => row.role !== 'drunk'),
      perceivedRoles: [],
    };
    expect(answerOf(renderAnswerContract(freeform(noDrunkSeats)))).toEqual({
      confirmed: true,
      players: [{
        seat: 2,
        role: 'imp',
        alignment: 'evil',
        alive: true,
        drunk: false,
        poisoned: false,
        perceivedRole: null,
        deadVoteAvailable: true,
      }],
    });
    expect(() => renderAnswerContract(freeform({ ...grimoireForm, perceivedRoles: [] })))
      .toThrow(/no legal answer/);
  });

  it('uses a generic contract for freeform questions without a form', () => {
    const contract = renderAnswerContract(freeform(undefined, { reason: 'malady', truth: 1 }));
    expect(contract.instructions).toContain('reference');
    expect(contract.example).toContain('answer');
    expect(answerOf(contract)).toBe('<按 prompt 要求返回 JSON 值>');
  });
});

describe('storyteller prompt assembly', () => {
  it('builds a versioned system and user prompt', () => {
    const prompt = buildStorytellerPrompt(freeform(numberInfo));
    expect(prompt.version).toBe(STORYTELLER_PROMPT_VERSION);
    expect(prompt.messages[0]).toEqual({ role: 'system', content: STORYTELLER_SYSTEM_PROMPT });
    expect(prompt.messages[1]?.role).toBe('user');

    const text = promptText(prompt);
    expect(text).toContain('【当前决策】');
    expect(text).toContain('【回答契约】');
    expect(text).toContain('"answer"');
    expect(text).not.toContain('【游戏上下文】');
    expect(text).not.toContain('schema');
  });

  it('adds optional game context without exposing functions', () => {
    const text = promptText(buildStorytellerPrompt(freeform(numberInfo), {
      phase: 'day',
      day: 2,
      publicFacts: ['1 号玩家被提名'],
    }));
    expect(text).toContain('【游戏上下文】');
    expect(text).toContain('"phase":"day"');
    expect(text).toContain('1 号玩家被提名');
  });

  it('keeps script and history in the shared prefix when the current state changes', () => {
    const stableContext = {
      script: { id: 'trouble-brewing', name: '暗流涌动', minPlayers: 5, maxPlayers: 15 },
      scriptRoles: [{ id: 'imp', name: '小恶魔', team: 'demon' as const }],
      history: {
        coverage: { firstSeq: 1, lastSeq: 1, firstDay: 0, lastDay: 0, totalEvents: 1, includedEvents: 1, omittedEvents: 0, truncated: false },
        days: [],
        entries: [{ seq: 1, day: 0, phase: 'night', delivery: 'public', event: { type: 'game.started' } }],
      } as const,
    };
    const player = { seat: 1, role: 'imp', alignment: 'evil', alive: true, drunk: false, poisoned: false,
      perceivedRole: null, deadVoteAvailable: true } as const;
    const before = buildStorytellerPrompt(freeform(numberInfo), {
      ...stableContext, players: [player], day: 1, phase: 'day',
    });
    const after = buildStorytellerPrompt(freeform(numberInfo), {
      ...stableContext, players: [{ ...player, alive: false }], day: 2, phase: 'night',
    });
    const context = /^【游戏上下文】\n([^\n]+)/.exec(before.messages[1]!.content);
    expect(context).toBeTruthy();
    expect(Object.keys(JSON.parse(context![1]!))).toEqual([
      'script', 'scriptRoles', 'history', 'phase', 'day', 'players',
    ]);
    const endOfHistory = before.messages[1]!.content.indexOf('"phase":"day"');
    const sharedPrefix = before.messages[1]!.content.slice(0, endOfHistory);
    expect(sharedPrefix).toContain('"type":"game.started"');
    expect(after.messages[1]!.content.startsWith(sharedPrefix)).toBe(true);
  });

  it('keeps the fixed output format in the system message', () => {
    const { messages: [system, user] } = buildStorytellerPrompt(freeform(numberInfo));
    expect(system?.content).toContain('【输出格式】');
    expect(system?.content).toContain('顶层只能有一个 "answer" 字段');
    expect(user?.content).not.toContain('【输出】');
  });

  it('shares existing history entries when new events update coverage', () => {
    const entries = [
      { seq: 1, day: 0, phase: 'night', delivery: 'public', event: { type: 'game.started' } },
      { seq: 2, day: 1, phase: 'day', delivery: 'public', event: { type: 'life.announced', seat: 2, alive: false } },
    ] as const;
    const history = {
      coverage: { firstSeq: 1, lastSeq: 1, firstDay: 0, lastDay: 0, totalEvents: 1, includedEvents: 1, omittedEvents: 0, truncated: false },
      days: [],
      entries: entries.slice(0, 1),
    };
    const before = buildStorytellerPrompt(freeform(numberInfo), { history });
    const after = buildStorytellerPrompt(freeform(numberInfo), { history: {
      ...history,
      entries,
      coverage: { ...history.coverage, lastSeq: 2, lastDay: 1, totalEvents: 2, includedEvents: 2 },
    } });
    const previous = before.messages[1]!.content;
    const current = after.messages[1]!.content;
    const endOfFirstEvent = previous.indexOf('}}]', previous.indexOf('"type":"game.started"')) + 2;
    expect(endOfFirstEvent).toBeGreaterThan(2);
    expect(current.startsWith(previous.slice(0, endOfFirstEvent))).toBe(true);
    expect(current).toContain('"lastSeq":2');
  });

  it('puts the scenario guide before role cards ordered by role id', () => {
    const query = { askerSeat: 2, targetSeat: 3, reading: 'role' as const, purpose: 'demonAmongTwo' as const };
    const question: StorytellerQuestion = {
      type: 'registerPlayer', prompt: '登记', player: { seat: 3, alive: true }, allowed: [{ role: 'imp' }],
      roleId: 'recluse', registrationQuery: { ...query, abilityRole: 'fortuneteller' },
    };
    const prompt = buildStorytellerPrompt(question, { directorGuides: {
      contentDigest: 'fixture', cards: { recluse: '陌客指南', fortuneteller: '占卜师指南' },
    } });
    expect(prompt.messages[1]!.content).toMatch(
      /【裁决指引】\n[\s\S]+\n\nfortuneteller\n占卜师指南\n\nrecluse\n陌客指南\n\n【回答契约】/,
    );
  });

  it('deduplicates repeated history seqs, identical knownIdentities and default player flags without losing facts', () => {
    const prompt = buildStorytellerPrompt(freeform(numberInfo), {
      phase: 'night',
      day: 1,
      pendingExecution: null,
      pendingInformation: [],
      players: [
        { seat: 1, role: 'imp', alignment: 'evil', alive: true, drunk: false, poisoned: false, perceivedRole: null, deadVoteAvailable: true, publicAlive: true },
        { seat: 2, role: 'drunk', alignment: 'good', alive: false, drunk: true, poisoned: false, perceivedRole: 'empath', deadVoteAvailable: true, publicAlive: true },
      ],
      knownIdentities: [
        { seat: 1, role: 'imp', alignment: 'evil' },
        { seat: 2, role: 'empath', alignment: 'good' },
      ],
      publicFacts: [
        JSON.stringify({ seq: 1, day: 0, phase: 'night', event: { type: 'game.started' } }),
        JSON.stringify({ seq: 99, day: 0, phase: 'night', event: { type: 'life.announced', seat: 2, alive: false } }),
      ],
      pastOutcomes: [
        { seq: 2, day: 0, phase: 'night', delivery: 'private', event: { type: 'information.received', recipientSeat: 2, displayRole: 'empath', channel: 'ability', actualMessage: { type: 'evilNeighborCount', count: 0 } } },
        { seq: 98, day: 0, phase: 'night', delivery: 'private', event: { type: 'information.received', recipientSeat: 2, displayRole: 'empath', channel: 'ability', actualMessage: { type: 'evilNeighborCount', count: 1 } } },
      ],
      ongoingChoices: [
        { seq: 3, day: 0, phase: 'night', delivery: 'truth', event: { type: 'setup.applied', role: 'fortuneteller', abilityKey: 'ft', rule: 'red-herring', targetSeat: 2 } },
      ],
      publicStatements: { coverage: { total: 0, included: 0, omitted: 0 }, entries: [] },
      history: {
        coverage: { firstSeq: 1, lastSeq: 3, firstDay: 0, lastDay: 0, totalEvents: 3, includedEvents: 3, omittedEvents: 0, truncated: false },
        days: [{ fromDay: 0, throughDay: 0, firstSeq: 1, lastSeq: 3, eventCount: 3, counts: { 'game.started': 1 } }],
        entries: [
          { seq: 1, day: 0, phase: 'night', delivery: 'public', event: { type: 'game.started' } },
          { seq: 2, day: 0, phase: 'night', delivery: 'private', event: { type: 'information.received', recipientSeat: 2, displayRole: 'empath', channel: 'ability', actualMessage: { type: 'evilNeighborCount', count: 0 } } },
          { seq: 3, day: 0, phase: 'night', delivery: 'truth', event: { type: 'setup.applied', role: 'fortuneteller', abilityKey: 'ft', rule: 'red-herring', targetSeat: 2 } },
        ],
      },
    });
    const user = prompt.messages[1]!.content;
    const ctxMatch = user.match(/【游戏上下文】\n([^\n]+)\n\n【当前决策】/);
    expect(ctxMatch).toBeTruthy();
    const ctx = JSON.parse(ctxMatch![1]!);
    expect(ctx.players).toEqual([
      { seat: 1, role: 'imp', alignment: 'evil', alive: true, deadVoteAvailable: true },
      { seat: 2, role: 'drunk', alignment: 'good', alive: false, deadVoteAvailable: true, drunk: true, perceivedRole: 'empath', publicAlive: true },
    ]);
    expect(ctx.knownIdentities).toEqual([{ seat: 2, role: 'empath', alignment: 'good' }]);
    expect(ctx.publicFacts).toHaveLength(1);
    expect(ctx.publicFacts[0]).toContain('"seq":99');
    expect(ctx.pastOutcomes).toHaveLength(1);
    expect(ctx.pastOutcomes[0].seq).toBe(98);
    expect(ctx.ongoingChoices).toBeUndefined();
    expect(ctx.pendingInformation).toBeUndefined();
    expect(ctx.pendingExecution).toBeUndefined();
    expect(ctx.publicStatements).toBeUndefined();
    expect(ctx.history.days).toBeUndefined();
  });

  it('builds a bounded repair prompt that repeats the contract', () => {
    const prompt = buildStorytellerRepairPrompt(freeform(confirmationForm), {
      previous: 'not json',
      error: 'invalid-json',
    });
    expect(prompt.messages.map((message) => message.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(prompt.messages[2]?.content).toBe('not json');
    expect(prompt.messages[3]?.content).toContain('invalid-json');
    expect(prompt.messages[3]?.content).toContain('【回答契约】');
    expect(promptText(prompt)).not.toContain('schema');
  });

  it('keeps both ends of an oversized previous answer without splitting code points', () => {
    const previous = 'HEAD' + 'x'.repeat(MAX_REPAIR_PREVIOUS_CHARS) + 'TAIL';
    const long = buildStorytellerRepairPrompt(freeform(confirmationForm), {
      previous,
      error: 'invalid-json',
    });
    const content = long.messages[2]?.content ?? '';
    expect(content.startsWith('HEAD')).toBe(true);
    expect(content.endsWith('TAIL')).toBe(true);
    expect(content).toContain('中段已截断');
    expect(content.length).toBeLessThanOrEqual(MAX_REPAIR_PREVIOUS_CHARS);

    const emoji = '😀'.repeat(MAX_REPAIR_PREVIOUS_CHARS);
    const unicode = buildStorytellerRepairPrompt(freeform(confirmationForm), {
      previous: emoji,
      error: 'invalid-json',
    });
    const unicodeContent = unicode.messages[2]?.content ?? '';
    expect(unicodeContent.length).toBeLessThanOrEqual(MAX_REPAIR_PREVIOUS_CHARS);
    expect(hasLoneSurrogate(unicodeContent)).toBe(false);
  });

  it('caps the repair error text and handles empty output', () => {
    const error = 'E'.repeat(MAX_REPAIR_ERROR_CHARS + 100);
    const long = buildStorytellerRepairPrompt(freeform(confirmationForm), {
      previous: 'not json',
      error,
    });
    const text = long.messages[3]?.content ?? '';
    expect(text).not.toContain(error);
    expect(text).toContain('中段已截断');

    const empty = buildStorytellerRepairPrompt(freeform(confirmationForm), {
      previous: '   ',
      error: '   ',
    });
    expect(empty.messages[2]?.content).toBe('（空）');
    expect(empty.messages[3]?.content).toContain('（未提供）');
  });

  it('is deterministic for the same question and context', () => {
    expect(buildStorytellerPrompt(freeform(numberInfo))).toEqual(buildStorytellerPrompt(freeform(numberInfo)));
  });
});

describe('storyteller answer envelope', () => {
  it('returns the raw answer without validating it', () => {
    expect(parseStorytellerResponse('{"answer":1}')).toBe(1);
    expect(parseStorytellerResponse('```json\n{"answer":1}\n```')).toBe(1);
    expect(parseStorytellerResponse('\uFEFF{"answer":false}')).toBe(false);
    expect(parseStorytellerResponse('{"answer":0}')).toBe(0);
    expect(parseStorytellerResponse('{"answer":null}')).toBeNull();
    expect(parseAnswerEnvelope({ answer: { confirmed: true } })).toEqual({ confirmed: true });
  });

  it('rejects invalid envelopes and prose', () => {
    expectReason(() => parseStorytellerResponse(''), 'empty');
    expectReason(() => parseStorytellerResponse('not json'), 'invalid-json');
    expectReason(() => parseStorytellerResponse('prose {"answer":1}'), 'invalid-json');
    expectReason(() => parseStorytellerResponse('[]'), 'not-object');
    expectReason(() => parseStorytellerResponse('{"value":1}'), 'missing-answer');
    expectReason(() => parseAnswerEnvelope(null), 'not-object');
  });
});
