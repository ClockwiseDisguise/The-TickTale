import { randomInt } from 'node:crypto';
import type { RandomSource } from '@ticktale/core';

export function createRandomSource(): RandomSource {
  const random: RandomSource = {
    next: () => randomInt(0, 2 ** 48 - 1) / (2 ** 48 - 1),
    int: (min, max) => randomInt(min, max),
    pick<T>(items: readonly T[]): T {
      if (!items.length) throw new Error('Cannot choose from an empty list');
      return items[random.int(0, items.length)]!;
    },
    shuffle<T>(items: readonly T[]): readonly T[] {
      const result = [...items];
      for (let index = result.length - 1; index > 0; index--) {
        const other = random.int(0, index + 1);
        [result[index], result[other]] = [result[other]!, result[index]!];
      }
      return result;
    },
  };
  return random;
}
