// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { allowPageAutoFocus, installMobileInput } from '../../src/shared/mobileInput';

let dispose: () => void;
const root = document.documentElement;
const viewport = Object.assign(new EventTarget(), { height: 700, offsetTop: 0, scale: 1 });
function resize(height: number) {
  viewport.height = height;
  viewport.dispatchEvent(new Event('resize'));
  vi.advanceTimersByTime(150);
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(viewport, { height: 700, offsetTop: 0, scale: 1 });
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal('innerHeight', 700);
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)' }));
  vi.stubGlobal('scrollBy', vi.fn());
  dispose = installMobileInput();
});

afterEach(() => {
  dispose();
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('reveals a short form through its submit button and leaves the user in control when panning', () => {
  document.body.innerHTML = '<form><input><button>创建房间</button></form>';
  const form = document.querySelector('form')!;
  vi.spyOn(form, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 300, 330, 270));
  form.querySelector('input')!.focus();
  expect(allowPageAutoFocus()).toBe(false);
  resize(650);
  expect(window.scrollBy).not.toHaveBeenCalled();
  resize(395);
  const offset = vi.mocked(window.scrollBy).mock.calls[0]?.[0] as ScrollToOptions;
  expect(300 + 270 - offset.top!).toBeLessThan(395);
  expect(300 - offset.top!).toBeGreaterThan(0);
  viewport.dispatchEvent(new Event('scroll'));
  vi.advanceTimersByTime(200);
  expect(window.scrollBy).toHaveBeenCalledTimes(1);
  resize(700);
  expect(root.hasAttribute('data-keyboard')).toBe(false);
});

it('keeps the chat in the visible area even if the keyboard resizes the layout, then restores it without blur', () => {
  document.body.innerHTML = '<form class="chat-compose"><textarea></textarea></form>';
  const editor = document.querySelector('textarea')!;
  editor.focus();
  vi.stubGlobal('innerHeight', 360);
  resize(360);
  expect(root.dataset.keyboard).toBe('chat');
  expect(root.style.getPropertyValue('--keyboard-view-height')).toBe('360px');
  vi.stubGlobal('innerHeight', 700);
  resize(700);
  expect(document.activeElement).toBe(editor);
  expect(root.style.getPropertyValue('--keyboard-view-height')).toBe('');
});

it('ignores zoom, read-only fields and desktop resizing', () => {
  const input = document.body.appendChild(document.createElement('input'));
  input.focus();
  viewport.scale = 2;
  resize(350);
  expect(root.hasAttribute('data-keyboard')).toBe(false);
  viewport.scale = 1;
  input.readOnly = true;
  resize(360);
  expect(root.hasAttribute('data-keyboard')).toBe(false);
  input.readOnly = false;
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  expect(allowPageAutoFocus()).toBe(true);
  resize(340);
  expect(root.hasAttribute('data-keyboard')).toBe(false);
});
