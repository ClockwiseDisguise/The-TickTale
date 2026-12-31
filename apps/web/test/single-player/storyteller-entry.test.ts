// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import html from '../../storyteller/index.html?raw';

vi.mock('../../src/features/single-player/guestApi', () => ({ openGuestTable: vi.fn() }));
vi.mock('../../src/storyteller', () => ({
  mountStoryteller() { document.getElementById('guest-boot')!.remove(); },
}));

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('游客首屏默认展示翻页之书，工作台接管后停止动画', async () => {
  const page = new DOMParser().parseFromString(html, 'text/html');
  document.body.append(page.getElementById('guest-boot')!);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.spyOn(Math, 'random').mockReturnValue(.99);
  const cancel = vi.fn();
  vi.stubGlobal('requestAnimationFrame', () => 42);
  vi.stubGlobal('cancelAnimationFrame', cancel);
  const svg = document.querySelector('#guest-boot svg')!;
  await import('../../src/storyteller-entry');
  await vi.dynamicImportSettled();
  expect(svg.getAttribute('data-design')).toBe('book');
  expect(svg.querySelector('path')).toBeTruthy();
  expect(svg.isConnected).toBe(false);
  expect(cancel).toHaveBeenCalledWith(42);
});
