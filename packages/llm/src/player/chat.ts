import type { SpeechAnswer } from './types.js';
import { keys, object, text } from './validation.js';

export const maxSpeechCodePoints = 300;
export const visibleSpeechPattern = /^(?!\s)(?![\s\S]*\s$)[^\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]+$/u;

export function parseSpeechAnswer(value: unknown): SpeechAnswer {
  const answer = object(value);
  if (Object.hasOwn(answer, 'silent')) {
    keys(answer, ['silent']);
    if (answer.silent !== true) throw new Error('silent 必须为 true');
    return { silent: true };
  }

  keys(answer, ['say']);
  const say = text(answer.say);
  if (say !== say.normalize('NFC') || !visibleSpeechPattern.test(say) || [...say].length > maxSpeechCodePoints) {
    throw new Error('发言必须是 1–300 个码点的单行 NFC 可见文本');
  }
  return { say };
}
