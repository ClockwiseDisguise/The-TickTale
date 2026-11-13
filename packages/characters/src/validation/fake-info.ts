import { gameInformationSchema, type GameInformation } from '@ticktale/core';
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
