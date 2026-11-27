// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LIVE2D_MODE_KEY, LIVE2D_MODEL_KEY } from '../../src/features/live2d/preferences';

beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
});

afterEach(() => {
  localStorage.clear();
});

it('defaults to off', async () => {
  const preferences = await import('../../src/features/live2d/preferences');
  expect(preferences.getLive2DMode()).toBe('off');
});

it('falls back to off for an unknown stored value', async () => {
  localStorage.setItem(LIVE2D_MODE_KEY, 'sometimes');
  const preferences = await import('../../src/features/live2d/preferences');
  expect(preferences.getLive2DMode()).toBe('off');
});

it('persists a chosen mode and notifies subscribers', async () => {
  const preferences = await import('../../src/features/live2d/preferences');
  const listener = vi.fn();
  const unsubscribe = preferences.subscribeLive2DMode(listener);

  preferences.setLive2DMode('global');

  expect(localStorage.getItem(LIVE2D_MODE_KEY)).toBe('global');
  expect(preferences.getLive2DMode()).toBe('global');
  expect(listener).toHaveBeenCalledTimes(1);
  unsubscribe();
});

it('picks up changes from another tab', async () => {
  const preferences = await import('../../src/features/live2d/preferences');
  expect(preferences.getLive2DMode()).toBe('off');
  const listener = vi.fn();
  const unsubscribe = preferences.subscribeLive2DMode(listener);

  localStorage.setItem(LIVE2D_MODE_KEY, 'game');
  window.dispatchEvent(new StorageEvent('storage', { key: LIVE2D_MODE_KEY }));

  expect(preferences.getLive2DMode()).toBe('game');
  expect(listener).toHaveBeenCalledTimes(1);
  unsubscribe();
});

it('defaults the model to the first entry and ignores unknown values', async () => {
  const preferences = await import('../../src/features/live2d/preferences');
  expect(preferences.getLive2DModel()).toBe('1');

  localStorage.setItem(LIVE2D_MODEL_KEY, 'mascot');
  expect(preferences.getLive2DModel()).toBe('1');
});

it('persists a chosen model and notifies subscribers', async () => {
  const preferences = await import('../../src/features/live2d/preferences');
  const listener = vi.fn();
  const unsubscribe = preferences.subscribeLive2DModel(listener);

  preferences.setLive2DModel('3');

  expect(localStorage.getItem(LIVE2D_MODEL_KEY)).toBe('3');
  expect(preferences.getLive2DModel()).toBe('3');
  expect(listener).toHaveBeenCalledTimes(1);
  unsubscribe();
});

it('picks up model changes from another tab', async () => {
  const preferences = await import('../../src/features/live2d/preferences');
  const listener = vi.fn();
  const unsubscribe = preferences.subscribeLive2DModel(listener);

  localStorage.setItem(LIVE2D_MODEL_KEY, '2');
  window.dispatchEvent(new StorageEvent('storage', { key: LIVE2D_MODEL_KEY }));

  expect(preferences.getLive2DModel()).toBe('2');
  expect(listener).toHaveBeenCalledTimes(1);
  unsubscribe();
});