import { CHAT_MESSAGE_MAX_CODE_POINTS as maxSpeechCodePoints, isVisibleText } from '@ticktale/core';
import type { SpeechAnswer, StateScope } from './types.js';
import { array, integer, keys, member, object, text, unique } from './validation.js';

export const maxSpeechBubbles = 2;
export { maxSpeechCodePoints };
export { VISIBLE_TEXT_PATTERN as visibleSpeechPattern } from '@ticktale/core';

type SpeechAnswerOptions = Pick<StateScope, 'maxBubbles'> & { readonly mentionSeats?: readonly number[] };

function parseBubble(value: unknown): string {
  const bubble = text(value);
  if (!isVisibleText(bubble, maxSpeechCodePoints)) {
    throw new Error(`发言必须是 1–${maxSpeechCodePoints} 个码点的单行 NFC 可见文本`);
  }
  return bubble;
}

export function parseSpeechAnswer(value: unknown, { maxBubbles = maxSpeechBubbles, mentionSeats }: SpeechAnswerOptions = {}): SpeechAnswer {
  const answer = object(value);
  if (Object.hasOwn(answer, 'silent')) {
    keys(answer, ['silent']);
    if (answer.silent !== true) throw new Error('silent 必须为 true');
    return { silent: true };
  }

  keys(answer, ['say', 'mentions']);
  if (!Array.isArray(answer.say) || answer.say.length < 1 || answer.say.length > maxBubbles) {
    throw new Error(`say 必须是 1–${maxBubbles} 条气泡的数组`);
  }
  const say = array(answer.say, parseBubble);
  if (!Object.hasOwn(answer, 'mentions')) return { say };
  if (mentionSeats === undefined) throw new Error('仅公聊可提供 mentions');
  if (!Array.isArray(answer.mentions) || answer.mentions.length < 1 || answer.mentions.length > 2) {
    throw new Error('mentions 必须是 1–2 个在场座号的数组');
  }
  const mentions = array(answer.mentions, seat => member(integer(seat), mentionSeats));
  unique(mentions);
  return { say, mentions };
}
