export function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object') throw new Error('需要 JSON 对象');
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new Error('需要 JSON 对象');
  return value as Record<string, unknown>;
}

export function keys(value: Record<string, unknown>, allowed: readonly string[], location?: string): void {
  if (Reflect.ownKeys(value).some(key => typeof key !== 'string' || !allowed.includes(key))) {
    // Callers supply fixed contract paths and fields; never echo rejected names or values.
    throw new Error(location ? `${location} 只能包含：${allowed.join('、')}` : '答案包含未允许的字段');
  }
}

export function optional<K extends string, V>(
  value: Record<string, unknown>, key: K, parse: (field: unknown) => V,
): Partial<Record<K, V>> {
  return Object.hasOwn(value, key) ? { [key]: parse(value[key]) } as Record<K, V> : {};
}

export function text(value: unknown): string {
  if (typeof value !== 'string') throw new Error('需要文本');
  return value;
}

export function finite(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('需要有限数值');
  return value;
}

export function integer(value: unknown, min = 1): number {
  const result = finite(value);
  if (!Number.isSafeInteger(result) || result < min) throw new Error('整数不在允许范围');
  return result;
}

export function boolean(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error('需要布尔值');
  return value;
}

export function array<T>(value: unknown, parse: (item: unknown) => T): T[] {
  if (!Array.isArray(value)) throw new Error('需要数组');
  return Array.from(value, parse);
}

export function unique<T>(values: readonly T[]): void {
  if (new Set(values).size !== values.length) throw new Error('候选或选择不能重复');
}

export function member<T>(value: unknown, candidates: readonly T[]): T {
  const selected = candidates.find(candidate => candidate === value);
  if (selected === undefined) throw new Error('选择不在允许的候选中');
  return selected;
}
