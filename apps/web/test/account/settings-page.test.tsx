// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SettingsPage } from '../../src/features/account/SettingsPage';
import type { UserProfile } from '../../src/shared/types';
import { profile } from '../fixtures/snapshots';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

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
