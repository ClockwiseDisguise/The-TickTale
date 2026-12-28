import { amnesiacFeedback, renderInformation } from '@ticktale/characters/reference';
import type { GameInformation } from '@ticktale/core';
import type { RolePresentation } from '../actions/roleCopy';
export { isAmnesiacInformation, isAmnesiacKind } from '@ticktale/characters/reference';

export const amnesiacPresentation: RolePresentation = {
  name: '失忆者', path: 'active', contentMode: 'standard',
  rolePrompt: '请选择一个角色。', submittedPrompt: '你提交了以下选择',
  hostPrompt: '失忆者选择了以下目标', waitingPrompt: '等待{actor}完成选择…', historyPrompt: '失忆者的选择',
  information: { subject: '本次信息', prompt: '请告知失忆者本次信息。', received: '你收到的信息', history: '已告知失忆者本次信息' },
};

export function receiptPrompt(message: GameInformation | undefined, viewer: 'storyteller' | 'player', actor: string, prefix: string) {
  if (message?.type === 'amnesiacFeedback') {
    return viewer === 'storyteller' ? `${actor}猜测「${message.question}」，${prefix}告知以下反馈`
      : `你猜测自己的能力是「${message.question}」`;
  }
  return viewer === 'storyteller' ? `${prefix}告知${actor}以下提示` : '你收到的提示';
}

export function amnesiacSummary(who: string, message: Extract<GameInformation, { type: 'amnesiacFeedback' | 'amnesiacClue' }>, name: (seat: number) => string) {
  if (message.type === 'amnesiacClue') return renderInformation(message, name).replace(/^你/u, () => who);
  return `${who}私下猜测能力「${message.question}」，收到反馈「${amnesiacFeedback[message.feedback].label}」。`;
}
