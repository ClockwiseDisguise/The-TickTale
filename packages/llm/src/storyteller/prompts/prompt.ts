import type { StorytellerQuestion } from '@ticktale/core';
import type { PromptMessage } from '../../client/chat-completion.js';
import type { StorytellerScenario } from '../content.js';
import { renderAnswerContract, type AnswerContract } from './contract.js';
import type { StorytellerPromptContext } from './context.js';
import { projectPresentedQuestion, questionForDisplay } from './projection.js';
import { STORYTELLER_PROMPT_TEXT, STORYTELLER_PROMPT_VERSION, STORYTELLER_SYSTEM_PROMPT } from './system.js';

export interface StorytellerPrompt {
  readonly version: number;
  readonly promptDigest: string;
  readonly messages: readonly PromptMessage[];
}

export const MAX_REPAIR_PREVIOUS_CHARS = 4000;
export const MAX_REPAIR_ERROR_CHARS = 500;
export const MAX_STORYTELLER_PROMPT_CHARS = 64_000;

const TRUNCATION_MARKER = '\n…（中段已截断）\n';

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/** 保留头尾，避免截掉末尾的 JSON 主体；切割点落在码点边界，不产生孤立代理项。 */
function truncateMiddle(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const budget = maxChars - TRUNCATION_MARKER.length;
  const headBudget = Math.floor(budget / 2);
  const tailBudget = budget - headBudget;
  let headEnd = headBudget;
  if (headEnd > 0 && isHighSurrogate(text.charCodeAt(headEnd - 1))) headEnd -= 1;
  let tailStart = text.length - tailBudget;
  if (tailStart < text.length && isLowSurrogate(text.charCodeAt(tailStart))) tailStart += 1;
  return text.slice(0, headEnd) + TRUNCATION_MARKER + text.slice(tailStart);
}

function truncatePrevious(previous: string): string {
  return truncateMiddle(previous, MAX_REPAIR_PREVIOUS_CHARS);
}

export function resolveStorytellerScenario(question: StorytellerQuestion): StorytellerScenario | undefined {
  if (question.type === 'registerPlayer') return 'registration';
  if (question.type === 'choosePlayer') return 'choose-player';
  if (question.type !== 'freeform') return undefined;
  switch (question.form?.type) {
    case 'bluffs': return 'bluffs';
    case 'information': return question.form.editable && question.form.shape !== 'none' ? 'fake-info' : undefined;
    case 'pairInformation': case 'dreamerInformation': {
      const reference = question.reference;
      return reference && typeof reference === 'object' && 'reason' in reference
        && (reference.reason === 'malady' || reference.reason === 'vortox') ? 'fake-info' : undefined;
    }
    case 'madness': return 'madness';
    case 'savantInformation': case 'artistInformation': case 'subjectiveInformation': case 'fishermanAdvice': case 'roleListInformation': return 'special-info';
    case 'informationPlanFilter': return 'registration';
    case 'informationPlan': return 'special-info';
    default: return undefined;
  }
}

function renderQuestionBlock(question: StorytellerQuestion, contract: AnswerContract, context?: StorytellerPromptContext): string {
  const projected = projectPresentedQuestion(question, context);
  const sections: string[] = [];
  sections.push(`【当前决策】\n${JSON.stringify(projected.question)}`);
  const scenario = resolveStorytellerScenario(question);
  const guides = scenario ? [STORYTELLER_PROMPT_TEXT.scenarios[scenario]] : [];
  const cards = context?.directorGuides?.cards;
  const guideRoles = [...new Set([question.roleId, question.registrationQuery?.abilityRole])].sort();
  for (const role of guideRoles) {
    if (role && cards && Object.hasOwn(cards, role)) guides.push(`${role}\n${cards[role]}`);
  }
  if (guides.length) sections.push('【裁决指引】\n' + guides.join('\n\n'));
  sections.push(`【回答契约】\n${contract.instructions}\n示例信封：\n${contract.example}`);
  // Reserve the same room in ordinary requests so a repair retains identical evidence.
  const repairReserve = MAX_REPAIR_PREVIOUS_CHARS + MAX_REPAIR_ERROR_CHARS
    + STORYTELLER_PROMPT_TEXT.repair.length + contract.instructions.length + contract.example.length + 1000;
  const budget = MAX_STORYTELLER_PROMPT_CHARS - STORYTELLER_SYSTEM_PROMPT.length
    - repairReserve - sections.join('\n\n').length - 20;
  if (budget < 0) throw new Error('当前题目与回答契约超出提示词预算');
  if (projected.context !== undefined) {
    sections.unshift(`【游戏上下文】\n${fitContext(compactContextForPrompt(projected.context), budget)}`);
  }
  return sections.join('\n\n');
}

function factSeq(row: unknown): number | undefined {
  if (typeof row !== 'string') return undefined;
  try {
    const parsed = JSON.parse(row) as { seq?: unknown };
    return typeof parsed.seq === 'number' ? parsed.seq : undefined;
  } catch {
    return undefined;
  }
}

/** 在不丢失信息的前提下移除与 history.entries / players 重复的字段及空容器。 */
function compactContextForPrompt(raw: Record<string, unknown>): Record<string, unknown> {
  // Serialize stable game metadata and history before the changing game state.
  const { gameId, script, scriptRoles, history: projectedHistory, ...currentState } = raw;
  const context: Record<string, unknown> = { gameId, script, scriptRoles, history: projectedHistory, ...currentState };
  const history = context.history as { entries?: { seq?: number }[]; days?: unknown[]; coverage?: { truncated?: boolean } } | undefined;
  const historySeqs = new Set<number>();
  if (history?.entries) {
    for (const entry of history.entries) {
      if (typeof entry.seq === 'number') historySeqs.add(entry.seq);
    }
    const { entries, days, coverage } = history;
    // Appending entries changes coverage, so write that metadata after the event list.
    context.history = { entries, ...(coverage?.truncated === false ? {} : { days }), coverage };
  }
  if (Array.isArray(context.pastOutcomes)) {
    const filtered = (context.pastOutcomes as { seq?: number }[]).filter(entry => typeof entry.seq !== 'number' || !historySeqs.has(entry.seq));
    if (filtered.length) context.pastOutcomes = filtered;
    else delete context.pastOutcomes;
  }
  if (Array.isArray(context.ongoingChoices)) {
    const filtered = (context.ongoingChoices as { seq?: number }[]).filter(entry => typeof entry.seq !== 'number' || !historySeqs.has(entry.seq));
    if (filtered.length) context.ongoingChoices = filtered;
    else delete context.ongoingChoices;
  }
  if (Array.isArray(context.publicFacts)) {
    const filtered = context.publicFacts.filter(row => {
      const seq = factSeq(row);
      return seq === undefined || !historySeqs.has(seq);
    });
    if (filtered.length) context.publicFacts = filtered;
    else delete context.publicFacts;
  }
  if (Array.isArray(context.players)) {
    const players = context.players as Record<string, unknown>[];
    if (Array.isArray(context.knownIdentities)) {
      const bySeat = new Map(players.map(player => [player.seat, player]));
      const diffs = (context.knownIdentities as { seat?: unknown; role?: unknown; alignment?: unknown }[]).filter(item => {
        const seat = bySeat.get(item.seat);
        return !seat || seat.role !== item.role || seat.alignment !== item.alignment;
      });
      if (diffs.length) context.knownIdentities = diffs;
      else delete context.knownIdentities;
    }
    context.players = players.map(player => {
      const compact: Record<string, unknown> = {
        seat: player.seat,
        role: player.role,
        alignment: player.alignment,
        alive: player.alive,
        deadVoteAvailable: player.deadVoteAvailable,
      };
      if (player.drunk === true) compact.drunk = true;
      if (player.poisoned === true) compact.poisoned = true;
      if (player.perceivedRole !== null && player.perceivedRole !== undefined) compact.perceivedRole = player.perceivedRole;
      if (player.publicAlive !== undefined && player.publicAlive !== player.alive) compact.publicAlive = player.publicAlive;
      return compact;
    });
  }
  if (Array.isArray(context.pendingInformation) && context.pendingInformation.length === 0) {
    delete context.pendingInformation;
  }
  if (context.pendingExecution === null) {
    delete context.pendingExecution;
  }
  const statements = context.publicStatements as { entries?: unknown[]; coverage?: { total?: number } } | undefined;
  if (statements && Array.isArray(statements.entries) && statements.entries.length === 0 && statements.coverage?.total === 0) {
    delete context.publicStatements;
  }
  const evidenceCoverage = context.evidenceCoverage as Record<string, { omitted?: number }> | undefined;
  if (evidenceCoverage) {
    const kept = Object.fromEntries(Object.entries(evidenceCoverage).filter(([key, value]) =>
      context[key] !== undefined || (value?.omitted ?? 0) > 0));
    if (Object.keys(kept).length) context.evidenceCoverage = kept;
    else delete context.evidenceCoverage;
  }
  return context;
}

function fitContext(context: Record<string, unknown>, budget: number): string {
  const history = context.history as {entries: unknown[]; days?: unknown[]; coverage: {includedEvents: number; omittedEvents: number; truncated: boolean}} | undefined;
  const statements = context.publicStatements as {entries: unknown[]; coverage: {included: number; omitted: number}} | undefined;
  const evidenceCoverage = context.evidenceCoverage as Record<string, {included: number; omitted: number}> | undefined;
  const optional = [
    {key: 'publicFacts', entries: context.publicFacts as unknown[] | undefined},
    {key: 'publicStatements', entries: statements?.entries},
    {key: 'history.days', entries: history?.days},
    {key: 'history.entries', entries: history?.entries},
    {key: 'pastOutcomes', entries: context.pastOutcomes as unknown[] | undefined},
  ];
  const omitted: Record<string, number> = {};
  let text = JSON.stringify(context);
  for (const section of optional) {
    while (text.length > budget && section.entries?.length) {
      section.entries.shift();
      omitted[section.key] = (omitted[section.key] ?? 0) + 1;
      if (section.key === 'history.entries' && history) {
        history.coverage.includedEvents -= 1;
        history.coverage.omittedEvents += 1;
        history.coverage.truncated = true;
      }
      if (section.key === 'publicStatements' && statements) {
        statements.coverage.included -= 1;
        statements.coverage.omitted += 1;
      }
      const coverage = evidenceCoverage?.[section.key];
      if (coverage) { coverage.included -= 1; coverage.omitted += 1; }
      context.omittedForPrompt = omitted;
      text = JSON.stringify(context);
    }
  }
  if (text.length > budget) throw new Error('当前局面和必要主持状态超出提示词预算');
  return text;
}

/** 构建一次普通裁决请求；后续 provider 直接把这些消息发给模型即可。 */
export function buildStorytellerPrompt(
  question: StorytellerQuestion,
  context?: StorytellerPromptContext,
): StorytellerPrompt {
  const displayed = questionForDisplay(question, context);
  return {
    version: STORYTELLER_PROMPT_VERSION,
    promptDigest: STORYTELLER_PROMPT_TEXT.digest,
    messages: [
      { role: 'system', content: STORYTELLER_SYSTEM_PROMPT },
      { role: 'user', content: renderQuestionBlock(displayed, renderAnswerContract(displayed), context) },
    ],
  };
}

/** 在解析或约束失败后构建纠错请求；只修正格式，不重新裁决。 */
export function buildStorytellerRepairPrompt(
  question: StorytellerQuestion,
  repair: { readonly previous: string; readonly error: string },
  context?: StorytellerPromptContext,
): StorytellerPrompt {
  const previous = repair.previous.trim().length === 0 ? '（空）' : truncatePrevious(repair.previous);
  const errorText = repair.error.trim();
  const error = errorText.length === 0 ? '（未提供）' : truncateMiddle(errorText, MAX_REPAIR_ERROR_CHARS);
  const displayed = questionForDisplay(question, context);
  const contract = renderAnswerContract(displayed);
  const instruction = [
    STORYTELLER_PROMPT_TEXT.repair,
    `错误：${error}`,
    `【回答契约】\n${contract.instructions}\n示例信封：\n${contract.example}`,
  ].join('\n\n');
  return {
    version: STORYTELLER_PROMPT_VERSION,
    promptDigest: STORYTELLER_PROMPT_TEXT.digest,
    messages: [
      { role: 'system', content: STORYTELLER_SYSTEM_PROMPT },
      { role: 'user', content: renderQuestionBlock(displayed, contract, context) },
      { role: 'assistant', content: previous },
      { role: 'user', content: instruction },
    ],
  };
}
