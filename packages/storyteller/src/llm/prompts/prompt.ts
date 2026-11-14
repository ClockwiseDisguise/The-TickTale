import type { StorytellerQuestion } from '@ticktale/core';
import { renderAnswerContract } from './contract.js';
import type { StorytellerPromptContext } from './context.js';
import { projectQuestion } from './projection.js';
import { STORYTELLER_PROMPT_VERSION, STORYTELLER_SYSTEM_PROMPT } from './system.js';

export interface PromptMessage {
  readonly role: 'system' | 'user' | 'assistant';
  readonly content: string;
}

export interface StorytellerPrompt {
  readonly version: number;
  readonly messages: readonly PromptMessage[];
}

export const MAX_REPAIR_PREVIOUS_CHARS = 4000;
export const MAX_REPAIR_ERROR_CHARS = 500;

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

function renderQuestionBlock(question: StorytellerQuestion, context?: StorytellerPromptContext): string {
  const projected = projectQuestion(question, context);
  const contract = renderAnswerContract(question);
  const sections: string[] = [];
  if (projected.context !== undefined) {
    sections.push(`【游戏上下文】\n${JSON.stringify(projected.context, null, 2)}`);
  }
  sections.push(`【当前决策】\n${JSON.stringify(projected.question, null, 2)}`);
  sections.push(`【回答契约】\n${contract.instructions}\n示例信封：\n${contract.example}`);
  sections.push('【输出】\n只输出一个 JSON 对象，且顶层只有 "answer" 字段。不要输出 Markdown、代码围栏、解释或思考过程。');
  return sections.join('\n\n');
}

/** 构建一次普通裁决请求；后续 provider 直接把这些消息发给模型即可。 */
export function buildStorytellerPrompt(
  question: StorytellerQuestion,
  context?: StorytellerPromptContext,
): StorytellerPrompt {
  return {
    version: STORYTELLER_PROMPT_VERSION,
    messages: [
      { role: 'system', content: STORYTELLER_SYSTEM_PROMPT },
      { role: 'user', content: renderQuestionBlock(question, context) },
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
  const contract = renderAnswerContract(question);
  const instruction = [
    '上一次回答无法解析或不符合约束。',
    '上一次输出见上一条 assistant 消息（过长时仅保留头尾）。',
    `错误：${error}`,
    '请保持原裁决意图，只修正格式或约束。',
    `【回答契约】\n${contract.instructions}\n示例信封：\n${contract.example}`,
    '只输出一个 JSON 对象，且顶层只有 "answer" 字段。不要输出其他内容。',
  ].join('\n\n');
  return {
    version: STORYTELLER_PROMPT_VERSION,
    messages: [
      { role: 'system', content: STORYTELLER_SYSTEM_PROMPT },
      { role: 'user', content: renderQuestionBlock(question, context) },
      { role: 'assistant', content: previous },
      { role: 'user', content: instruction },
    ],
  };
}
