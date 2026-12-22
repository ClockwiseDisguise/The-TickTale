import { expect, it } from 'vitest';
import type { FreeformQuestion, QuestionForm } from '@ticktale/core';
import { projectQuestion, renderAnswerContract } from '../src/storyteller/prompts/index.js';
import { buildStorytellerPrompt, buildStorytellerRepairPrompt, MAX_STORYTELLER_PROMPT_CHARS } from '../src/storyteller/prompts/prompt.js';
import { projectInformationMessage } from '../src/storyteller/prompts/information.js';

const question = (form: QuestionForm): FreeformQuestion<unknown> => ({ type: 'freeform', prompt: '私密说书裁定', actorSeat: 1, roleId: 'artist', form, schema: { parse: value => value } });
const answer = (form: QuestionForm) => JSON.parse(renderAnswerContract(question(form)).example).answer;

it('方士和郎中使用实际题型，提示中不混入额外私密字段', () => {
  const roles = { type: 'fangshiRoles', roles: ['monk','imp'] } as const;
  const form: QuestionForm = {type:'roleListInformation',allowedRoleIds:['monk','imp','slayer'],minCount:2,maxCount:2,
    value:{type:'fangshiRoles',roles:[...roles.roles]}};
  expect(answer(form)).toEqual(roles);
  expect(projectInformationMessage({...roles,roles:[...roles.roles],secretSeats:[2,4]})).toEqual(roles);
  const contract = renderAnswerContract({type:'freeform',roleId:'langzhong',prompt:'给出一个词',schema:{parse:v=>v},
    textInput:{label:'词语',maxLength:64,multiline:false,submitLabel:'发送'}});
  expect(JSON.parse(contract.example).answer).toBe('夜晚');
  expect(contract.instructions).toContain('一个有意义的词语');
});

it('preserves explicit count alternatives when a player choice is rendered for the storyteller', () => {
  const choice = { type: 'choosePlayer', prompt: '选择', candidates: [1, 2].map(seat => ({ seat, alive: true })),
    count: { min: 0, max: 2, allowedCounts: [0, 2] } } as const;
  expect(projectQuestion(choice).question.count).toEqual(choice.count);
  expect(renderAnswerContract(choice).instructions).toContain('0 或 2');
});

it('Dreamer contract selects a permitted pair for the exact target and excludes unknown private fields', () => {
  const form = { type: 'dreamerInformation', targetSeat: 2, goodRoles: ['monk'], evilRoles: ['imp'], pairs: [{ goodRole: 'monk', evilRole: 'imp', internalTruth: 'private-marker' }], privateCache: 'private-marker' } as unknown as QuestionForm;
  expect(answer(form)).toEqual({ type: 'dreamerRoles', player: { seat: 2 }, goodRole: 'monk', evilRole: 'imp' });
  expect(projectQuestion(question(form)).question.form).toEqual({ type: 'dreamerInformation', targetSeat: 2, goodRoles: ['monk'], evilRoles: ['imp'], pairs: [{ goodRole: 'monk', evilRole: 'imp' }] });
  expect(JSON.stringify(projectQuestion(question(form)))).not.toMatch(/private-marker|schema/);
});

it.each(['oneTrue', 'bothFalse', 'unrestricted'] as const)('Savant contract preserves %s and separates private truth annotations from statement text', truthPolicy => {
  const form: QuestionForm = { type: 'savantInformation', truthPolicy };
  const contract = renderAnswerContract(question(form)); const example = JSON.parse(contract.example).answer;
  expect(example.type).toBe('savantStatements'); expect(example.statements).toHaveLength(2);
  expect(example.truths).toEqual(truthPolicy === 'bothFalse' ? [false, false] : [true, false]);
  expect(contract.instructions).toContain('truths');
  expect(contract.instructions).toContain('不');
  expect(projectQuestion(question(form)).question.form).toEqual(form);
});

it('Artist contract obeys the permitted answer list and keeps the private question exact', () => {
  const form: QuestionForm = { type: 'artistInformation', question: '恶魔是3号吗？', answers: ['no'] };
  expect(answer(form)).toEqual({ type: 'artistAnswer', question: '恶魔是3号吗？', answer: 'no' });
  expect(projectQuestion(question(form)).question.form).toEqual(form);
});

it('Madness projection exposes the selected seat and evidence without serializing a trusted player snapshot', () => {
  const form = { type: 'madness', player: { seat: 2, alive: true, role: 'imp', status: { privateSecret: 'private-marker' } }, evidence: '公开声明了另一个角色', role: 'monk', privateCache: 'private-marker' } as QuestionForm;
  expect(answer(form)).toEqual({ execute: false });
  expect(projectQuestion(question(form)).question.form).toEqual({ type: 'madness', player: { seat: 2, alive: true }, evidence: '公开声明了另一个角色', role: 'monk' });
  expect(JSON.stringify(projectQuestion(question(form)))).not.toContain('private-marker');
});

it('Boolean ruling contract returns a literal boolean and preserves both labels', () => {
  const form: QuestionForm = { type: 'booleanRuling', yesLabel: '允许原恶魔击杀', noLabel: '阻止原恶魔击杀' };
  expect(answer(form)).toBe(false); expect(projectQuestion(question(form)).question.form).toEqual(form);
});

it.each(['truthful', 'unrestricted', 'false'] as const)('subjective contract preserves %s and returns both values in one answer', policy => {
  const references = [{ type: 'generalAdvantage' as const, advantage: 'good' as const }, { type: 'generalAdvantage' as const, advantage: 'evil' as const }];
  const form: QuestionForm = { type: 'subjectiveInformation', references, policy };
  expect(answer(form)).toEqual({ reference: references[0], message: references[policy === 'false' ? 1 : 0] });
  expect(projectQuestion(question(form)).question.form).toEqual(form);
});

it('Fisherman contract provides a typed suggestion and the policy-constrained private quality judgement', () => {
  const form: QuestionForm = { type: 'fishermanAdvice', alignment: 'evil', truthPolicy: 'unhelpful', maxLength: 4096 };
  expect(answer(form)).toMatchObject({ type: 'fishermanAdvice', helpsTeamWin: false });
  expect(projectQuestion(question(form)).question.form).toEqual(form);
});

it('Godfather list contract keeps empty lists legal and projects only authorized role choices', () => {
  const form = { type: 'roleListInformation', allowedRoleIds: ['saint', 'recluse'], minCount: 0, maxCount: 2,
    value: { type: 'outsiderRoles', roles: [] }, privateCache: 'private-marker' } as QuestionForm;
  expect(answer(form)).toEqual({ type: 'outsiderRoles', roles: [] });
  expect(projectQuestion(question(form)).question.form).toEqual({ type: 'roleListInformation', allowedRoleIds: ['saint', 'recluse'], minCount: 0, maxCount: 2, value: { type: 'outsiderRoles', roles: [] } });
});

it('information plans return server option identifiers and retain exact revision and variant', () => {
  const form: QuestionForm = { type: 'informationPlan', plan: { id: 'plan1', revision: 4, actionId: 'action1', options: [
    { id: 'option1', message: { type: 'evilNeighborCount', count: 1 }, registrationVariantIds: ['variant1'] }], defaultVariantByOption: { option1: 'variant1' } },
    registrationVariants: [{ id: 'variant1', changes: [{ queryId: 'query1', purpose: 'firstNightInformation', targetSeat: 2, reading: 'alignment', role: 'recluse', team: 'outsider', alignment: 'evil' }] }] };
  expect(answer(form)).toEqual({ planId: 'plan1', revision: 4, optionId: 'option1', registrationVariantId: 'variant1' });
  expect(projectQuestion(question(form)).question.form).toEqual(form);
});

it('keeps every first-night pair and its registration evidence within the initial and repair prompt budgets', () => {
  const id = 'a'.repeat(36) + ':information-query:1:information';
  const pairs = Array.from({ length: 15 }, (_, i) => Array.from({ length: i }, (_, j) => [j + 1, i + 1] as const)).flat();
  const roles = ['washerwoman', 'librarian', 'investigator', 'chef', 'empath', 'fortuneteller', 'monk',
    'undertaker', 'ravenkeeper', 'virgin', 'slayer', 'soldier', 'mayor'];
  const options = pairs.flatMap(([first, second], i) => roles.map((role, j) => ({
    id: `${id}:o${i * roles.length + j}`,
    message: { type: 'twoPlayersOneRole' as const, players: [{ seat: first }, { seat: second }] as [{ seat: number }, { seat: number }], role },
    registrationVariantIds: i % 2 ? ['variant1'] : [],
  })));
  const absent = { id: id + ':absent', message: { type: 'noTownsfolk' as const }, registrationVariantIds: [] };
  const plan = { id, revision: 4, actionId: 'first-night', options: [absent, ...options],
    defaultVariantByOption: Object.fromEntries(options.filter(option => option.registrationVariantIds.length).map(option => [option.id, 'variant1'])) };
  const q = question({ type: 'informationPlan', plan, registrationVariants: [{ id: 'variant1', changes: [] }] });
  const initial = buildStorytellerPrompt(q);
  const repair = buildStorytellerRepairPrompt(q, { previous: 'x'.repeat(64000), error: 'invalid option' });
  for (const prompt of [initial, repair]) {
    expect(prompt.messages.reduce((sum, message) => sum + message.content.length, 0)).toBeLessThanOrEqual(MAX_STORYTELLER_PROMPT_CHARS);
  }
  expect(repair.messages[1]!.content).toBe(initial.messages[1]!.content);
  const projected = JSON.parse(initial.messages[1]!.content.split('【当前决策】\n')[1]!.split('\n')[0]!).form.plan;
  expect(projected.options).toEqual([absent]);
  const restored = new Map();
  for (const group of projected.pairGroups) {
    for (const [a, b, suffix] of group.pairs) {
      restored.set(projected.optionIdPrefix + suffix, [a, b, group.role, group.registrationVariantIds, group.defaultVariantId]);
    }
  }
  expect(restored).toEqual(new Map(options.map(({ id, message, registrationVariantIds }) => [
    id, [...message.players.map(p => p.seat), message.role, registrationVariantIds, plan.defaultVariantByOption[id]],
  ])));
});

it('candidate filters retain the server scope and return only an index in the current query', () => {
  const form: QuestionForm = { type: 'informationPlanFilter', planId: 'p', revision: 2, queryId: 'q', targetSeat: 3, reading: 'alignment',
    candidates: [{ seat: 3, role: 'recluse', team: 'outsider', alignment: 'good' }, { seat: 3, role: 'recluse', team: 'outsider', alignment: 'evil' }] };
  expect(answer(form)).toEqual({ planId: 'p', revision: 2, queryId: 'q', candidateIndex: 0 });
  expect(projectQuestion(question(form)).question.form).toEqual(form);
});

it('information choice projects only authorized canonical alternatives and its example selects an alternative', () => {
  const form = { type: 'information', shape: 'choice', editable: true, targets: [2], value: { type: 'playerRole', player: { seat: 2, actualRole: 'private-marker' }, role: 'monk', privateCache: 'private-marker' },
    choices: [{ type: 'playerRole', player: { seat: 2, actualRole: 'private-marker' }, role: 'imp', privateCache: 'private-marker' }] } as unknown as QuestionForm;
  const expected = { type: 'playerRole', player: { seat: 2 }, role: 'imp' };
  expect(answer(form)).toEqual(expected);
  const projected = projectQuestion(question(form));
  expect(projected.question.form).toMatchObject({ shape: 'choice', choices: [expected] });
  expect(JSON.stringify(projected)).not.toContain('private-marker');
});

it('projects only the Balloonist notification fields from trusted storyteller metadata', () => {
  expect(projectInformationMessage({ type: 'balloonistPlayer', player: { seat: 2, role: 'imp', team: 'demon' }, previousType: 'minion' }))
    .toEqual({ type: 'balloonistPlayer', player: { seat: 2 } });
});

it('rejects form contracts that have no legal answer instead of inventing an out-of-contract example', () => {
  expect(() => answer({ type: 'dreamerInformation', targetSeat: 2, goodRoles: ['monk'], evilRoles: ['imp'], pairs: [] })).toThrow();
  expect(() => answer({ type: 'artistInformation', question: '问题', answers: [] })).toThrow();
  expect(() => answer({ type: 'information', shape: 'choice', editable: true, targets: [], value: { type: 'demonVoted', yes: true }, choices: [] })).toThrow();
});
