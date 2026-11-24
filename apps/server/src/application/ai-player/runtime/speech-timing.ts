import type { PlayerSpeechTrigger } from '@ticktale/llm/player';

type TimeRange = readonly [number, number];

export const speechDelaysMs: Readonly<Record<PlayerSpeechTrigger, TimeRange>> = {
  opening: [3000, 8000], proactive: [3000, 8000], reply: [2000, 6000], defense: [2000, 6000],
};

export const speechOrder: Readonly<Record<PlayerSpeechTrigger, number>> = {
  defense: 0, reply: 1, opening: 2, proactive: 3,
};

export function randomIndex(length: number, random: () => number): number {
  const value = random();
  if (!Number.isFinite(value) || value < 0 || value >= 1) throw new RangeError('random() 必须返回 [0, 1) 内的数');
  return Math.floor(value * length);
}

export function sampleSpeechTime([min, max]: TimeRange, random: () => number): number {
  return min === max ? min : min + randomIndex(max - min + 1, random);
}
