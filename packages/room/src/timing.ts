import { RoomError } from './errors.js';

export type TimeKey = 'night' | 'chat' | 'nomination' | 'debate' | 'vote';
export type GameTimes = Record<TimeKey, number>;
export const DEFAULT_TIMES: Readonly<GameTimes> = Object.freeze({ night: 45, chat: 300, nomination: 30, debate: 60, vote: 5 });
const bounds: Record<TimeKey, readonly [number, number]> = { night: [15, 120], chat: [60, 600], nomination: [10, 120], debate: [15, 180], vote: [5, 30] };
export function assertTime(key: string, value: number): asserts key is TimeKey {
  const range = Object.hasOwn(bounds, key) ? bounds[key as TimeKey] : undefined;
  if (!range || !Number.isInteger(value) || value < range[0] || value > range[1]) throw new RoomError('invalid-configuration', '时间超出允许范围');
}
