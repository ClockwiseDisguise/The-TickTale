import { gameInformationSchema, type GameInformation, type InformationForm, type QuestionSchema } from '@ticktale/core';
export class FakeInfoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FakeInfoError';
  }
}
export function validateFakeInfo(value: unknown): GameInformation {
  const result = gameInformationSchema.safeParse(value);
  if (!result.success)
    throw new FakeInfoError(result.error.message);
  return result.data;
}

function equal(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const a = Object.entries(left); const b = Object.entries(right);
  return a.length === b.length && a.every(([key, value]) => Object.hasOwn(right, key) && equal(value, (right as Record<string, unknown>)[key]));
}

/** Authorize the value, never changes to type, target or extra fields. */
export function informationSchema(form: InformationForm): QuestionSchema<GameInformation> {
  return { parse(value) {
    const answer = validateFakeInfo(value);
    if (form.shape === 'none' || !form.editable) {
      if (!equal(answer, form.value)) throw new FakeInfoError('information must match the confirmed result');
      return validateFakeInfo(form.value);
    }
    const field = form.field; const selected = (answer as unknown as Record<string, unknown>)[field];
    if (!equal({ ...answer, [field]: form.value[field] }, form.value)) throw new FakeInfoError('information shape and targets are fixed');
    if (form.shape === 'number' && (typeof selected !== 'number' || !Number.isInteger(selected) || selected < form.min || selected > form.max)) throw new FakeInfoError('information count is outside legal bounds');
    if (form.shape === 'boolean' && typeof selected !== 'boolean') throw new FakeInfoError('information requires a boolean');
    if (form.shape === 'role' && (typeof selected !== 'string' || !form.roles.includes(selected))) throw new FakeInfoError('information role is outside the script');
    return validateFakeInfo({ ...form.value, [field]: selected! });
  } };
}
