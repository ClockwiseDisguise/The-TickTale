// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ProfilePage } from '../../src/features/account/ProfilePage';
import type { ProfileTransport } from '../../src/features/account/ProfilePage';
import { HttpFailure } from '../../src/shared/network';
import type { UserProfile } from '../../src/shared/types';
import { profile } from '../fixtures/snapshots';

const themes = [
  {
    id: 'bubble_gold', name: '花边信纸', url: '/api/bubble-themes/bubble_gold/0123456789abcdef.png',
    width: 325, height: 150, slice: { top: 50, right: 62, bottom: 40, left: 112 }, scaleBp: 620,
    textColor: '#294643', disabled: false,
  },
  {
    id: 'bubble_old', name: '旧气泡', url: '/api/bubble-themes/bubble_old/0123456789abcdef.webp',
    width: 200, height: 100, slice: { top: 20, right: 20, bottom: 20, left: 20 }, scaleBp: 1000,
    textColor: '#ffffff', disabled: true,
  },
];

beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function stubCatalogs() {
  const fetcher = vi.fn(async (path: string) => {
    if (path === '/api/avatar-frames') return Response.json({ frames: [] });
    if (path === '/api/bubble-themes') return Response.json({ themes });
    throw new Error(`Unexpected request: ${path}`);
  });
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}

function renderProfile(current: UserProfile, updateProfile: ProfileTransport['updateProfile']) {
  const onUpdate = vi.fn();
  render(<ProfilePage profile={current} transport={{ updateProfile }} onUpdate={onUpdate}
    onHome={() => {}} activeRoom={null} onResume={() => {}} notify={() => {}} />);
  return onUpdate;
}

it('lists the catalog, blocks disabled themes and saves the chosen theme', async () => {
  const fetcher = stubCatalogs();
  const updated = { ...profile, bubbleThemeId: 'bubble_gold' };
  const updateProfile = vi.fn(async () => updated);
  const onUpdate = renderProfile(profile, updateProfile);

  await waitFor(() => expect(fetcher).toHaveBeenCalledWith('/api/bubble-themes', expect.anything()));
  fireEvent.click(screen.getByRole('button', { name: '气泡主题' }));
  expect(await screen.findByRole('radio', { name: /花边信纸/ })).toBeTruthy();
  expect((screen.getByRole('radio', { name: /旧气泡/ }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText('已停用')).toBeTruthy();

  fireEvent.click(screen.getByRole('radio', { name: /花边信纸/ }));
  await waitFor(() => expect(updateProfile).toHaveBeenCalledWith(profile, { bubbleThemeId: 'bubble_gold' }));
  expect(onUpdate).toHaveBeenCalledWith(updated);
});

it('shows the equipped theme and restores the native bubble with the clear option', async () => {
  stubCatalogs();
  const current = { ...profile, bubbleThemeId: 'bubble_gold' };
  const cleared = { ...profile };
  const updateProfile = vi.fn(async () => cleared);
  const onUpdate = renderProfile(current, updateProfile);

  expect(await screen.findByText('气泡主题：花边信纸')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '气泡主题' }));
  fireEvent.click(await screen.findByRole('radio', { name: /原生气泡/ }));

  await waitFor(() => expect(updateProfile).toHaveBeenCalledWith(current, { bubbleThemeId: null }));
  expect(onUpdate).toHaveBeenCalledWith(cleared);
});

it('explains a removed theme and reloads the catalog', async () => {
  const fetcher = stubCatalogs();
  const updateProfile = vi.fn(async () => { throw new HttpFailure('gone', 404, 'bubble-theme-not-found'); });
  renderProfile({ ...profile, bubbleThemeId: 'bubble_gold' }, updateProfile);

  fireEvent.click(screen.getByRole('button', { name: '气泡主题' }));
  fireEvent.click(await screen.findByRole('radio', { name: /原生气泡/ }));
  expect(await screen.findByText('这个气泡主题已不存在，请重新选择。')).toBeTruthy();
  await waitFor(() => expect(fetcher.mock.calls.filter(([path]) => path === '/api/bubble-themes')).toHaveLength(3));
});