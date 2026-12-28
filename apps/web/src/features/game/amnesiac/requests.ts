import type { privateForms } from '@ticktale/characters/reference';

/** The daily guess and the assigned ability have independent private requests. */
const maskedVisitInputs = {
  privateQuestion: 'question',
  privateRequest: 'none',
  privateTarget: 'seat',
  privateInvitation: 'seat',
} as const satisfies Record<typeof privateForms[number], 'question' | 'none' | 'seat'>;

export type MaskedVisitKey = keyof typeof maskedVisitInputs;
export const amnesiacVisitInputs = { amnesiac: 'question', ...maskedVisitInputs } as const;
