// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Live2DMascot } from '../../src/features/live2d/Live2DMascot';

const model = vi.hoisted(() => ({
  on: vi.fn(), load: vi.fn(), destroy: vi.fn(), getMotions: vi.fn(() => ({})),
}));
vi.mock('l2d/dist/index.js', () => ({ init: () => model }));

afterEach(() => { cleanup(); vi.useRealTimers(); vi.resetAllMocks(); });

async function mount() {
  vi.useFakeTimers();
  const view = render(<Live2DMascot modelId="1" />);
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(model.load).toHaveBeenCalledOnce();
  return { ...view, loaded: model.on.mock.calls[0]![1] as () => void };
}

it('releases a stalled model and ignores a late loaded event', async () => {
  model.load.mockReturnValue(new Promise(() => {}));
  const { container, loaded } = await mount();
  act(() => vi.advanceTimersByTime(15_000));
  expect(model.destroy).toHaveBeenCalledOnce();
  act(loaded);
  expect(container.querySelector('[data-live2d-ready="true"]')).toBeNull();
  expect(model.getMotions).not.toHaveBeenCalled();
});

it('cleans up a silent load failure without waiting for the page to unmount', async () => {
  model.load.mockResolvedValue(undefined);
  const { unmount } = await mount();
  expect(model.destroy).toHaveBeenCalledOnce();
  unmount();
  expect(model.destroy).toHaveBeenCalledOnce();
});

it('keeps a ready model until unmount and stops its timeout', async () => {
  model.load.mockImplementation(async () => model.on.mock.calls[0]![1]());
  const { container, unmount } = await mount();
  act(() => vi.advanceTimersByTime(20_000));
  expect(container.querySelector('[data-live2d-ready="true"]')).toBeTruthy();
  expect(model.destroy).not.toHaveBeenCalled();
  unmount();
  expect(model.destroy).toHaveBeenCalledOnce();
});
