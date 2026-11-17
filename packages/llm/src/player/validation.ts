export function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('需要 JSON 对象');
  return value as Record<string, unknown>;
}

export function keys(value: Record<string, unknown>, allowed: readonly string[]): void {
  if (Object.keys(value).some(key => !allowed.includes(key))) throw new Error('答案包含未允许的字段');
}

export function text(value: unknown, max = 4000): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error('文本为空或过长');
  return value;
}

export function integer(value: unknown, min = 1): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) throw new Error('整数不在允许范围');
  return value;
}

export function boolean(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error('需要布尔值');
  return value;
}

export function unique<T>(values: readonly T[]): readonly T[] {
  if (!Array.isArray(values) || new Set(values).size !== values.length) throw new Error('候选或选择不能重复');
  return values;
}

export function member<T>(value: unknown, candidates: readonly T[]): T {
  const selected = candidates.find(candidate => candidate === value);
  if (selected === undefined) throw new Error('选择不在允许的候选中');
  return selected;
}
