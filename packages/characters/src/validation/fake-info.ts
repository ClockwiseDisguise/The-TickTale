import type { InformationForm, LearnQuery, QuestionSchema } from '@ticktale/core';


export class FakeInfoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FakeInfoError';
  }
}

function describe(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'an array';
  return typeof value;
}


/** Minimum payload shape for character-authored misinformation. */
export function validateFakeInfo(value: unknown): LearnQuery {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new FakeInfoError(`fake info must be a LearnQuery object, got ${describe(value)}`);
  }
  const type = (value as { type?: unknown }).type;
  if (typeof type !== 'string' || type.length === 0) {
    throw new FakeInfoError(
      `fake info must carry a non-empty string "type", got ${describe(type)}`,
    );
  }
  return value as LearnQuery;
}

function equal(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const a = Object.entries(left); const b = Object.entries(right);
  return a.length === b.length && a.every(([key, value]) => Object.hasOwn(right, key) && equal(value, (right as Record<string, unknown>)[key]));
}

/** Authorize the value, never changes to type, target or extra fields. */
export function informationSchema(form: InformationForm): QuestionSchema<LearnQuery> {
  return { parse(value) {
    const answer = validateFakeInfo(value);
    if (form.shape === 'none' || !form.editable) {
      if (!equal(answer, form.value)) throw new FakeInfoError('information must match the confirmed result');
      return form.value;
    }
    const field = form.field; const selected = answer[field];
    if (!equal({ ...answer, [field]: form.value[field] }, form.value)) throw new FakeInfoError('information shape and targets are fixed');
    if (form.shape === 'number' && (typeof selected !== 'number' || !Number.isInteger(selected) || selected < form.min || selected > form.max)) throw new FakeInfoError('information count is outside legal bounds');
    if (form.shape === 'boolean' && typeof selected !== 'boolean') throw new FakeInfoError('information requires a boolean');
    if (form.shape === 'role' && (typeof selected !== 'string' || !form.roles.includes(selected))) throw new FakeInfoError('information role is outside the script');
    return { ...form.value, [field]: selected! };
  } };
}
