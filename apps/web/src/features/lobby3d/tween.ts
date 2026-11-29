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

export const cubicOut: Ease = progress => {
  const t = 1 - clamp01(progress);
  return 1 - t * t * t;
};
