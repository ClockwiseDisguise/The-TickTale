import type { GameInformation } from '@ticktale/core';
import { renderClue } from './clues.js';

export const guessFeedbackType = 'amnesiacFeedback';
type Feedback = Extract<GameInformation, { type: typeof guessFeedbackType }>;
type Receipt = Feedback | Extract<GameInformation, { type: 'amnesiacClue' }>;

export function isAmnesiacKind(kind?: string): kind is Receipt['type'] {
  return kind === 'amnesiacClue' || kind === guessFeedbackType;
}

export function isAmnesiacInformation(message?: GameInformation): message is Receipt {
  return isAmnesiacKind(message?.type);
}

export function isGuessFeedback(message?: GameInformation): message is Feedback {
  return message?.type === guessFeedbackType;
}

export function renderAmnesiacInformation(message: Receipt, name: (seat: number) => string, roleName: (role: string) => string) {
  return isGuessFeedback(message) ? renderFeedback(message) : renderClue(message, name, roleName);
}

export const amnesiacFeedback = {
  cold: { label: '相差较远', description: '你的猜测和实际能力还有较大差距。' },
  warm: { label: '部分符合', description: '你猜对了能力的一部分。' },
  hot: { label: '非常接近', description: '你已经非常接近答案了。' },
  correct: { label: '完全正确', description: '你准确地猜出了自己的能力。' },
} as const;

export function renderFeedback(message: Feedback) {
  return `能力猜测「${message.question}」的反馈是「${amnesiacFeedback[message.feedback].label}」。`;
}
