import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';
import type { QuestionForm, StorytellerContextSnapshot, StorytellerQuestion } from '@ticktale/core';
import * as llm from '../src/index.js';

const freeform = (form: QuestionForm): Extract<StorytellerQuestion, { type: 'freeform' }> =>
  ({ type: 'freeform', prompt: '裁决', form, schema: { parse: value => value } });
const seats = Array.from({ length: 9 }, (_, i) => ({ seat: i + 1, alive: true }));
const roles = seats.map(({ seat }) => ({ id: 'role-' + seat, name: '角色' + seat, team: 'townsfolk' as const }));
const choose: StorytellerQuestion = { type: 'choosePlayer', roleId: 'imp', prompt: '传位', candidates: seats, count: { min: 1, max: 1 } };
const bluffs = freeform({ type: 'bluffs', roles, count: 3 });
const info = { type: 'information', targets: [3], shape: 'boolean', field: 'yes', value: { type: 'demonVoted', yes: true } } as const;

it('routes only the six discretionary scenarios and keeps fixed information free of scenario advice', () => {
  const cases: [StorytellerQuestion, string | undefined][] = [
    [bluffs, 'bluffs'], [choose, 'choose-player'],
    [{ type: 'registerPlayer', prompt: '登记', player: seats[0]!, allowed: [] }, 'registration'],
    [freeform({ ...info, editable: true }), 'fake-info'], [freeform({ ...info, editable: false }), undefined],
    [freeform({ type: 'madness', player: seats[0]!, evidence: '发言' }), 'madness'],
    [freeform({ type: 'savantInformation', truthPolicy: 'bothFalse' }), 'special-info'],
    [freeform({ type: 'artistInformation', question: '是吗', answers: ['yes'] }), 'special-info'],
    [{ type: 'chooseRole', prompt: '选择', candidates: roles }, undefined],
  ];
  const pair = freeform({ type: 'pairInformation', pairs: [{ first: 2, second: 3, roles: ['monk'] }], allowNone: false, noneType: 'noTownsfolk' });
  const dreamer = freeform({ type: 'dreamerInformation', targetSeat: 1, goodRoles: ['monk'], evilRoles: ['imp'], pairs: [{ goodRole: 'monk', evilRole: 'imp' }] });
  cases.push([pair, undefined], [{ ...dreamer, reference: { reason: 'information' } }, undefined]);
  for (const question of [pair, dreamer]) for (const reason of ['malady', 'vortox']) {
    cases.push([{ ...question, reference: { reason } }, 'fake-info']);
  }
  const assets = llm.loadStorytellerPromptText();
  for (const [question, scenario] of cases) {
    const [system, user] = llm.buildStorytellerPrompt(question).messages;
    expect(system?.content).toBe(assets.system);
    const attached = Object.entries(assets.scenarios).filter(([, guide]) => user?.content.includes(guide)).map(([key]) => key);
    expect(attached).toEqual(scenario ? [scenario] : []);
    expect(user?.content.includes('【裁决指引】')).toBe(Boolean(scenario));
  }
  const repair = llm.buildStorytellerRepairPrompt(choose, { previous: '', error: 'invalid-json' });
  expect(repair.messages[3]?.content).toContain(assets.repair);
  expect(repair.messages[0]?.content).toBe(assets.system);
});

it('rejects broken manifest entries and changes its immutable digest when only a guide changes', () => {
  expect(typeof llm.loadStorytellerPromptText).toBe('function');
  const dir = mkdtempSync(join(tmpdir(), 'storyteller-guides-'));
  const root = pathToFileURL(dir + '/');
  try {
    cpSync(new URL('../content/storyteller/', import.meta.url), dir, { recursive: true });
    const asset = new URL('scenarios/madness.md', root);
    const first = llm.loadStorytellerPromptText(root);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.scenarios)).toBe(true);
    writeFileSync(asset, first.scenarios.madness + '\n选择前核对证词。');
    expect(llm.loadStorytellerPromptText(root).digest).not.toBe(first.digest);
    const manifestFile = new URL('manifest.json', root);
    const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
    for (const change of [{ extra: true }, { repair: manifest.system }, { system: '../other.md' },
      { protocolVersion: -1 }, { contentVersion: 'invalid' }, { scenarios: {} }]) {
      writeFileSync(manifestFile, JSON.stringify({ ...manifest, ...change }));
      expect(() => llm.loadStorytellerPromptText(root)).toThrow(/manifest\.json/);
    }
    writeFileSync(manifestFile, JSON.stringify(manifest));
    writeFileSync(asset, '   ');
    expect(() => llm.loadStorytellerPromptText(root)).toThrow(/madness\.md/);
    rmSync(asset);
    expect(() => llm.loadStorytellerPromptText(root)).toThrow(/madness\.md/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

it('retains the whitelisted balance of actual living seats, unused ghost votes and resolved executions when clipping', () => {
  const base = { alive: true, publicAlive: true, deadVoteAvailable: true, drunk: false, poisoned: false, perceivedRole: null };
  const snapshot: StorytellerContextSnapshot = { gameId: 'g', phase: 'day', day: 3,
    players: [{ ...base, seat: 1, role: 'imp', alignment: 'evil' },
      { ...base, seat: 2, role: 'monk', alignment: 'good' },
      { ...base, seat: 3, role: 'spy', alignment: 'evil', alive: false },
      { ...base, seat: 4, role: 'drunk', alignment: 'good', alive: false, deadVoteAvailable: false }],
    scriptRoles: [{ id: 'imp', team: 'demon' }], releasedJournalSeqs: [],
    journal: [{ id: 'g:j1', seq: 1, day: 2, phase: 'day', audience: { kind: 'public' }, category: 'publicAction',
      event: { type: 'execution.resolved', seat: 1, died: false } }] };
  const context = llm.buildStorytellerContext(snapshot, choose);
  const expected = { aliveTotal: 2, aliveGood: 1, aliveEvil: 1, demonAlive: true, deadVotesRemaining: 1, day: 3,
    executedCount: 1, finalThreeApproaching: true };
  expect(context.balanceSummary).toEqual(expected);
  const prompt = llm.buildStorytellerPrompt(choose, { ...context, balanceSummary: { ...expected, debug: 'hidden' } as typeof expected,
    publicFacts: ['x'.repeat(65000)] }).messages[1]!.content;
  expect(JSON.parse(prompt.split('\n\n【当前决策】')[0]!.split('【游戏上下文】\n')[1]!).balanceSummary).toEqual(expected);
  const hidden = llm.buildStorytellerContext({ ...snapshot,
    players: snapshot.players.map(row => row.seat === 1 ? { ...row, role: null } : row),
  }, choose);
  expect(hidden.balanceSummary?.demonAlive).toBe(false);
  const hiddenPrompt = llm.buildStorytellerPrompt(choose, hidden).messages[1]!.content;
  expect(JSON.parse(hiddenPrompt.split('\n\n【当前决策】')[0]!.split('【游戏上下文】\n')[1]!).players[0].role).toBeNull();
});

it('varies unordered candidate presentation across games, pins repair and leaves the engine arrays intact', () => {
  const questions: StorytellerQuestion[] = [choose, { type: 'chooseRole', prompt: '选角色', candidates: roles }, bluffs];
  for (const question of questions) {
    const before = JSON.stringify(question);
    const orders = new Set<string>();
    for (const gameId of ['a', 'b', 'c', 'd', 'e']) {
      const context = { gameId, day: 1 };
      const projected = llm.projectQuestion(question, context).question;
      const candidates = (projected.candidates ?? (projected.form as { roles: unknown[] }).roles) as { id?: string; seat?: number }[];
      const ids = candidates.map(item => item.id ?? item.seat);
      orders.add(JSON.stringify(ids));
      const prompt = llm.buildStorytellerPrompt(question, context);
      const repair = llm.buildStorytellerRepairPrompt(question, { previous: 'invalid', error: 'bad' }, context);
      expect(repair.messages.slice(0, 2)).toEqual(prompt.messages);
      const example = JSON.parse(prompt.messages[1]!.content.split('示例信封：\n')[1]!.split('\n')[0]!).answer;
      expect(example).toEqual(question.type === 'chooseRole' ? ids[0] : ids.slice(0, question.type === 'choosePlayer' ? 1 : 3));
    }
    expect(orders.size).toBeGreaterThan(1);
    expect(JSON.stringify(question)).toBe(before);
  }
});

it('separates repeated gateway decisions before the next journal event and ignores input insertion order', () => {
  const context = { gameId: 'g', day: 1, decisionId: 'g:d1' };
  const first = llm.projectQuestion(choose, context).question.candidates;
  expect(llm.projectQuestion({ ...choose, candidates: [...seats].reverse() }, context).question.candidates).toEqual(first);
  const second = { ...context, decisionId: 'g:d2' };
  expect(llm.projectQuestion(choose, second).question.candidates).not.toEqual(first);
});
