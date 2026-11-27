// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import {
  clampLayout,
  heightForWidth,
  LIVE2D_LAYOUT_KEY,
  readLayout,
  saveLayout,
} from '../../src/features/live2d/layout';

afterEach(() => {
  localStorage.clear();
});

it('keeps the box inside the viewport', () => {
  expect(clampLayout({ left: -40, top: 900, width: 240 }, 800, 600))
    .toEqual({ left: 0, top: 400, width: 240 });
});

it('bounds the width and keeps the 6:5 aspect ratio', () => {
  expect(heightForWidth(150)).toBe(125);
  expect(heightForWidth(240)).toBe(200);
  expect(clampLayout({ left: 0, top: 0, width: 40 }, 800, 600).width).toBe(96);
  expect(clampLayout({ left: 0, top: 0, width: 900 }, 800, 600).width).toBe(480);
  expect(clampLayout({ left: 0, top: 0, width: 300 }, 320, 600).width).toBe(300);
  expect(clampLayout({ left: 0, top: 0, width: 480 }, 800, 300).width).toBeCloseTo(340.8);
});

it('uses the model aspect for height and vertical clamping', () => {
  const aspect = 4464 / 3285;

  expect(heightForWidth(240, aspect)).toBeCloseTo(176.6, 1);
  expect(clampLayout({ left: 0, top: 500, width: 480 }, 800, 600, aspect).top).toBeCloseTo(246.77, 1);
  expect(clampLayout({ left: 0, top: 0, width: 480 }, 800, 300, aspect).width).toBeCloseTo(385.9, 1);

  saveLayout({ left: 20, top: 500, width: 480 });
  expect(readLayout(aspect)?.top).toBeCloseTo(414.77, 1);
});

it('restores a saved layout', () => {
  saveLayout({ left: 20, top: 30, width: 200 });

  expect(JSON.parse(localStorage.getItem(LIVE2D_LAYOUT_KEY) ?? 'null'))
    .toEqual({ left: 20, top: 30, width: 200 });
  expect(readLayout()).toEqual({ left: 20, top: 30, width: 200 });
});

it('ignores malformed saved layouts', () => {
  localStorage.setItem(LIVE2D_LAYOUT_KEY, 'nope');
  expect(readLayout()).toBeNull();

  localStorage.setItem(LIVE2D_LAYOUT_KEY, JSON.stringify({ left: '1', top: 2, width: 200 }));
  expect(readLayout()).toBeNull();
});