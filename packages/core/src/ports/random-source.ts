/** 带种子的随机数端口；核心层从不直接读全局随机源。 */
export interface RandomSource {
  next(): number;
  int(minInclusive: number, maxExclusive: number): number;
  pick<T>(items: readonly T[]): T;
  shuffle<T>(items: readonly T[]): readonly T[];
}
