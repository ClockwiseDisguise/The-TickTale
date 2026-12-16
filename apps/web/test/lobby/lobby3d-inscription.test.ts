// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { createInscription } from '../../src/features/lobby3d/inscription';

it('reverses the same particle path and replays it without the intro delay', () => {
  const container = document.createElement('div');
  const canvas = document.createElement('canvas');
  container.append(canvas);
  canvas.width = canvas.height = 1;
  const context = {
    fillText: vi.fn(), clearRect: vi.fn(), fillRect: vi.fn(),
    getImageData: () => ({ data: [255, 255, 255, 255] }),
  };
  Object.defineProperty(canvas, 'getContext', { value: () => context });
  const draw = createInscription(canvas, '钟')!;
  const written = () => container.classList.contains('is-written');
  draw(2, false);
  expect(context.fillRect).not.toHaveBeenCalled();
  draw(2.7, false);
  const [x, y] = context.fillRect.mock.lastCall!;
  draw(4, false);
  expect(written()).toBe(true);
  draw(4.65, true);
  expect(written()).toBe(false);
  expect(context.fillRect).toHaveBeenCalledTimes(2);
  expect(context.fillRect.mock.lastCall![0]).toBeCloseTo(x);
  expect(context.fillRect.mock.lastCall![1]).toBeCloseTo(y);
  draw(5.4, true);
  draw(6, true);
  expect(context.fillRect).toHaveBeenCalledTimes(2);
  draw(6.65, false);
  expect(context.fillRect).toHaveBeenCalledTimes(3);
  expect(context.fillRect.mock.lastCall![0]).toBeCloseTo(x);
  expect(context.fillRect.mock.lastCall![1]).toBeCloseTo(y);
  draw(7.4, false);
  expect(written()).toBe(true);
  draw(7.8, true);
  draw(8.3, false);
  expect(written()).toBe(true);
});
