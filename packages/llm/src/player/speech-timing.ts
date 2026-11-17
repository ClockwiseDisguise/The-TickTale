import type { PlayerSpeechTiming, PlayerSpeechTrigger, SpeechTimeRange } from './speech-scheduler-types.js';

const triggers: readonly PlayerSpeechTrigger[] = ['opening', 'proactive', 'mentioned', 'reply', 'defense'];
const defaultDelays: Readonly<Record<PlayerSpeechTrigger, SpeechTimeRange>> = {
  opening: [3000, 8000], proactive: [3000, 8000], mentioned: [2000, 6000], reply: [2000, 6000], defense: [2000, 6000],
};
const defaultPriority: Readonly<Record<PlayerSpeechTrigger, number>> = { defense: 0, reply: 1, mentioned: 2, opening: 3, proactive: 4 };

function milliseconds(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('发言时间与优先级必须是非负整数');
  return value;
}
function range(value: SpeechTimeRange): SpeechTimeRange {
  if (!Array.isArray(value) || value.length !== 2) throw new RangeError('随机时间需要最小值与最大值');
  const min = milliseconds(value[0]), max = milliseconds(value[1]);
  if (min > max || !Number.isSafeInteger(max - min + 1)) throw new RangeError('随机时间范围无效');
  return [min, max];
}

export function speechTiming(options: PlayerSpeechTiming) {
  const delaysMs = { ...defaultDelays };
  const priority = { ...defaultPriority };
  for (const trigger of triggers) {
    delaysMs[trigger] = range(options.delaysMs?.[trigger] ?? defaultDelays[trigger]);
    priority[trigger] = milliseconds(options.priority?.[trigger] ?? defaultPriority[trigger]);
  }
  return {
    delaysMs, priority,
    publicGapMs: range(options.publicGapMs ?? [2000, 4000]),
    publicCooldownMs: range(options.publicCooldownMs ?? [10000, 20000]),
    directCooldownMs: range(options.directCooldownMs ?? [2000, 6000]),
    humanPauseMs: milliseconds(options.humanPauseMs ?? 2000),
  };
}

export function sampleSpeechTime(range: SpeechTimeRange, random: () => number): number {
  if (range[0] === range[1]) return range[0];
  const value = random();
  if (!Number.isFinite(value) || value < 0 || value >= 1) throw new RangeError('random() 必须返回 [0, 1) 内的数');
  return range[0] + Math.floor(value * (range[1] - range[0] + 1));
}
