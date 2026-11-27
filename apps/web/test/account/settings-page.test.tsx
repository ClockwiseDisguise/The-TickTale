// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SettingsPage } from '../../src/features/account/SettingsPage';
import type { UserProfile } from '../../src/shared/types';
import { profile } from '../fixtures/snapshots';

afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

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

it('keeps the Live2D mascot preference in this browser', () => {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/ai-presets') return Response.json({ presets: [] });
    if (path === '/api/accounts/me/ai-settings') return Response.json({ entries: [], updatedAt: null });
    throw new Error(path);
  }));
  render(<SettingsPage profile={profile} transport={{ updateProfile: vi.fn() }} onUpdate={() => {}} onHome={() => {}} notify={() => {}} />);

  expect(screen.getByRole('radio', { name: '关闭' }).getAttribute('aria-checked')).toBe('true');
  fireEvent.click(screen.getByRole('radio', { name: '全局' }));

  expect(localStorage.getItem('ticktale.live2d.mode')).toBe('global');
  expect(screen.getByRole('radio', { name: '全局' }).getAttribute('aria-checked')).toBe('true');

  expect(screen.getByRole('radio', { name: '模型 1' }).getAttribute('aria-checked')).toBe('true');
  fireEvent.click(screen.getByRole('radio', { name: '模型 3' }));

  expect(localStorage.getItem('ticktale.live2d.model')).toBe('3');
  expect(screen.getByRole('radio', { name: '模型 3' }).getAttribute('aria-checked')).toBe('true');
});
