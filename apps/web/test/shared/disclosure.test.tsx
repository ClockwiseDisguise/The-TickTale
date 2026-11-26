// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Disclosure } from '../../src/shared/ui/Disclosure';

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.motion;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('keeps the details open during collapse after keyboard activation and preserves the draft', () => {
  vi.useFakeTimers();
  const view = render(<Disclosure title="编辑备注" defaultOpen><input aria-label="备注" defaultValue="草稿" /></Disclosure>);
  const details = view.container.querySelector('details')!;
  const summary = details.querySelector('summary')!;
  const draft = screen.getByRole('textbox', { name: '备注' }) as HTMLInputElement;
  fireEvent.change(draft, { target: { value: '新草稿' } });
  summary.focus();
  // jsdom omits the browser's synthesized click on keyboard activation.
  fireEvent.click(summary, { detail: 0 });
  expect(document.activeElement).toBe(summary);
  expect(summary.getAttribute('aria-expanded')).toBe('false');
  expect(details.open).toBe(true);
  expect(screen.queryByRole('textbox', { name: '备注' })).toBeNull();
  act(() => vi.advanceTimersByTime(219));
  expect(details.open).toBe(true);
  act(() => vi.advanceTimersByTime(1));
  expect(details.open).toBe(false);
  fireEvent.click(summary, { detail: 0 });
  expect(details.open).toBe(true);
  expect(screen.getByRole('textbox', { name: '备注' })).toBe(draft);
  expect(draft.value).toBe('新草稿');
});

it('reopens on a new reveal key even with the dramatic exit still pending', () => {
  vi.useFakeTimers();
  document.documentElement.dataset.motion = 'dramatic';
  const view = render(<Disclosure title="选择结果" revealKey="first">当前结果</Disclosure>);
  const details = view.container.querySelector('details')!;
  const summary = details.querySelector('summary')!;
  expect(details.open).toBe(true);
  fireEvent.click(summary);
  act(() => vi.advanceTimersByTime(220));
  expect(details.open).toBe(true);
  view.rerender(<Disclosure title="选择结果" revealKey="second">当前结果</Disclosure>);
  act(() => vi.advanceTimersByTime(260));
  expect(details.open).toBe(true);
  expect(summary.getAttribute('aria-expanded')).toBe('true');
});

it('honors direct native opening and closes immediately when reduced motion is enabled', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const view = render(<Disclosure title="选择结果"><button>查看结果</button></Disclosure>);
  const details = view.container.querySelector('details')!;
  details.open = true;
  fireEvent(details, new Event('toggle'));
  expect(screen.getByRole('button', { name: '查看结果' })).toBeTruthy();
  fireEvent.click(details.querySelector('summary')!);
  expect(details.open).toBe(false);
});
