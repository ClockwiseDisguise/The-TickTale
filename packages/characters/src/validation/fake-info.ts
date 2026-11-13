import type { LearnQuery } from '@ticktale/core';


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
