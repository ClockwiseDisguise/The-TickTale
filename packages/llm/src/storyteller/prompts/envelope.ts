export type StorytellerResponseFailureReason =
  | 'empty'
  | 'invalid-json'
  | 'not-object'
  | 'missing-answer';

export class StorytellerResponseError extends Error {
  readonly reason: StorytellerResponseFailureReason;

  constructor(reason: StorytellerResponseFailureReason, message: string) {
    super(message);
    this.name = 'StorytellerResponseError';
    this.reason = reason;
  }
}

const CODE_FENCE = /^```(?:json)?\s*\r?\n?([\s\S]*?)\r?\n?```$/i;

/**
 * 解析模型输出并取出 answer 原值。这里不做领域校验或规范化；
 * freeform 的 schema 与其余答案仍由原网关最终裁定。
 */
export function parseStorytellerResponse(raw: string): unknown {
  let text = raw.replace(/^\uFEFF/, '').trim();
  if (text.length === 0) throw new StorytellerResponseError('empty', '模型返回为空');
  const fenced = CODE_FENCE.exec(text);
  if (fenced) text = fenced[1]!.trim();
  if (text.length === 0) throw new StorytellerResponseError('empty', '模型返回为空');

  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new StorytellerResponseError('invalid-json', '模型返回不是合法 JSON');
  }
  return parseAnswerEnvelope(value);
}

/** 供 JSON mode provider 处理已经解析过的对象。 */
export function parseAnswerEnvelope(value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new StorytellerResponseError('not-object', '答案信封必须是 JSON 对象');
  }
  if (!Object.hasOwn(value, 'answer')) {
    throw new StorytellerResponseError('missing-answer', '答案信封缺少 answer 字段');
  }
  return (value as { readonly answer: unknown }).answer;
}
