export type Ease = (progress: number) => number;

export function clamp01(value: number) {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

export const linear: Ease = progress => clamp01(progress);

export const sineInOut: Ease = progress => -(Math.cos(Math.PI * clamp01(progress)) - 1) / 2;

export const power1Out: Ease = progress => {
  const t = clamp01(progress);
  return 1 - (1 - t) * (1 - t);
};

// GSAP clamps elastic amplitudes below 1, so elastic.out(0.1) behaves like the default spring.
export function elasticOut(progress: number): number {
  if (progress <= 0) return 0;
  if (progress >= 1) return 1;
  const period = 0.3;
  const offset = period / 4;
  return 1 + Math.pow(2, -10 * progress) * Math.sin(((progress - offset) * 2 * Math.PI) / period);
}
