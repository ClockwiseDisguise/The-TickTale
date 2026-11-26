// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SettingsPage } from '../../src/features/account/SettingsPage';
import { SeatDisplaySettings } from '../../src/features/game/seats/SeatDisplaySettings';
import { mountApp } from '../../src/bootstrap';
import type { UserProfile } from '../../src/shared/types';
import { profile } from '../fixtures/snapshots';

const MOTION_KEY = 'ticktale.motion-mode';
afterEach(() => {
  cleanup();
  localStorage.removeItem(MOTION_KEY);
  delete document.documentElement.dataset.motion;
  vi.unstubAllGlobals();
});

function initializeMotionInApp(expected: string) {
  const root = document.createElement('div');
  root.id = 'root';
  document.body.append(root);
  let view: ReturnType<typeof mountApp> | undefined;
  try {
    act(() => {
      view = mountApp();
      expect(document.documentElement.dataset.motion).toBe(expected);
    });
  } finally {
    act(() => view?.unmount());
    root.remove();
  }
}

it('scopes the own records to everyone, friends or self', async () => {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/ai-presets') return Response.json({ presets: [] });
    if (path === '/api/accounts/me/ai-settings') return Response.json({ entries: [], updatedAt: null });
    throw new Error(path);
  }));
  const onUpdate = vi.fn();
  const transport = {
    updateProfile: vi.fn(async (_current: UserProfile, patch: { displayName?: string; avatar?: string; recordsVisibility?: 'public' | 'friends' | 'private' }): Promise<UserProfile> => ({ ...profile, ...patch })),
  };
  render(<SettingsPage profile={profile} transport={transport} onUpdate={onUpdate} onHome={() => {}} notify={() => {}} />);
  fireEvent.click(screen.getByRole('radio', { name: '仅好友' }));
  await waitFor(() => expect(transport.updateProfile).toHaveBeenCalledWith(profile, { recordsVisibility: 'friends' }));
  expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ recordsVisibility: 'friends' }));
  fireEvent.click(screen.getByRole('radio', { name: '仅自己' }));
  await waitFor(() => expect(transport.updateProfile).toHaveBeenCalledWith(profile, { recordsVisibility: 'private' }));
});

it('reflects stored motion on startup and synchronizes both settings controls', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ entries: [], presets: [], updatedAt: null })));
  localStorage.setItem(MOTION_KEY, 'dramatic');
  initializeMotionInApp('dramatic');

  const transport = { updateProfile: async () => profile };
  render(<>
    <SettingsPage profile={profile} transport={transport} onUpdate={() => {}} onHome={() => {}} notify={() => {}} />
    <SeatDisplaySettings avatars seatView={null} seatCount={8} onAvatarsChange={() => {}} onSeatViewChange={() => {}} />
  </>);
  fireEvent.click(screen.getByRole('button', { name: '座位显示设置' }));
  expect(screen.getByRole('radio', { name: '戏剧沉浸' }).getAttribute('aria-checked')).toBe('true');
  fireEvent.click(screen.getByRole('radio', { name: '克制' }));
  expect(screen.getByRole('radio', { name: '克制灵动' }).getAttribute('aria-checked')).toBe('true');
  expect(localStorage.getItem(MOTION_KEY)).toBe('subtle');
  expect(document.documentElement.dataset.motion).toBe('subtle');

  const subtle = screen.getByRole('radio', { name: '克制灵动' });
  subtle.focus();
  fireEvent.keyDown(subtle, { key: 'ArrowRight' });
  expect(screen.getByRole('radio', { name: '戏剧' }).getAttribute('aria-checked')).toBe('true');
  expect(document.activeElement).toBe(screen.getByRole('radio', { name: '戏剧沉浸' }));
  expect(localStorage.getItem(MOTION_KEY)).toBe('dramatic');

  localStorage.removeItem(MOTION_KEY);
  fireEvent(window, new StorageEvent('storage', { key: MOTION_KEY, oldValue: 'dramatic', storageArea: localStorage }));
  expect(screen.getByRole('radio', { name: '克制' }).getAttribute('aria-checked')).toBe('true');
  expect(document.documentElement.dataset.motion).toBe('subtle');
  await screen.findByText('AI 说书人');
});

it('defaults to subtle for invalid saved motion values', () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({})));
  localStorage.setItem(MOTION_KEY, 'invalid');
  initializeMotionInApp('subtle');
});
