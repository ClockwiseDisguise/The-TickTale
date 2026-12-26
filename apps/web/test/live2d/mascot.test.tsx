// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Live2DMascot } from '../../src/features/live2d/Live2DMascot';

const model = vi.hoisted(() => ({
  on: vi.fn(), load: vi.fn(), destroy: vi.fn(), getMotions: vi.fn(() => ({})),
  getHitAreaBounds: vi.fn(() => [{ name: 'face', x: 0, y: 0, w: 1, h: 1 }]), setExpression: vi.fn(),
}));
vi.mock('l2d/dist/index.js', () => ({ init: () => model }));

afterEach(() => { cleanup(); vi.useRealTimers(); vi.resetAllMocks(); vi.unstubAllGlobals(); });

async function mount() {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({
    FileReferences: { Motions: {} },
    Commands: { face: [{ Name: 'smile', Expression: 'smile' }] },
    HitAreas: [{ Name: 'face', Motion: 'face:smile' }],
  }) })));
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

it('only triggers interactions on taps, ignoring drags, cancelled gestures and resizes', async () => {
  model.load.mockImplementation(async () => model.on.mock.calls[0]![1]());
  const { container } = await mount();
  const dock = container.querySelector<HTMLElement>('.live2d-dock')!;
  const resize = dock.querySelector<HTMLElement>('.live2d-dock__resize')!;
  dock.setPointerCapture = resize.setPointerCapture = vi.fn();
  dock.getBoundingClientRect = () => new DOMRect(0, 0, 240, 200);
  const point = { pointerId: 1, button: 0, clientX: 40, clientY: 40 };
  fireEvent.pointerDown(dock, point);
  fireEvent.pointerMove(dock, { ...point, clientX: 60 });
  fireEvent.pointerUp(dock, point);
  fireEvent.pointerDown(dock, point);
  fireEvent.pointerCancel(dock, point);
  fireEvent.pointerDown(resize, point);
  fireEvent.pointerUp(dock, point);
  expect(model.setExpression).not.toHaveBeenCalled();
  fireEvent.pointerDown(dock, point);
  fireEvent.pointerUp(dock, point);
  expect(model.setExpression).toHaveBeenCalledWith('smile');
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
