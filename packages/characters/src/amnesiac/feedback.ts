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
  cold: { label: '冰冷', description: '你的猜测与答案相去甚远。' },
  warm: { label: '温暖', description: '你找对了一些方向。' },
  hot: { label: '火热', description: '你已经非常接近答案了。' },
  correct: { label: '猜中', description: '你准确地猜出了自己的能力。' },
} as const;

export function renderFeedback(message: Feedback) {
  return `能力猜测「${message.question}」的反馈是「${amnesiacFeedback[message.feedback].label}」。`;
}
