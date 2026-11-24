// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ProfilePage } from '../../src/features/account/ProfilePage';
import type { ProfileTransport } from '../../src/features/account/ProfilePage';
import type { UserProfile } from '../../src/shared/types';
import { profile } from '../fixtures/snapshots';

const frames = [
  { id: 'frame_gold', name: '金边', url: '/api/avatar-frames/frame_gold/0123456789abcdef.png', disabled: false },
  { id: 'frame_old', name: '旧框', url: '/api/avatar-frames/frame_old/0123456789abcdef.png', disabled: true },
];

beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function stubFrames() {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/avatar-frames') return Response.json({ frames });
    if (path === '/api/bubble-themes') return Response.json({ themes: [] });
    throw new Error(`Unexpected request: ${path}`);
  }));
}

function renderProfile(current: UserProfile, updateProfile: ProfileTransport['updateProfile']) {
  const onUpdate = vi.fn();
  render(<ProfilePage profile={current} transport={{ updateProfile }} onUpdate={onUpdate}
    onHome={() => {}} activeRoom={null} onResume={() => {}} notify={() => {}} />);
  return onUpdate;
}

it('lists the catalog, blocks disabled frames and saves the chosen frame', async () => {
  stubFrames();
  const updated = { ...profile, avatarFrameId: 'frame_gold' };
  const updateProfile = vi.fn(async () => updated);
  const onUpdate = renderProfile(profile, updateProfile);

  fireEvent.click(screen.getByRole('button', { name: '换头像框' }));
  expect(await screen.findByRole('radio', { name: /金边/ })).toBeTruthy();
  expect((screen.getByRole('radio', { name: /旧框/ }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText('已停用')).toBeTruthy();

  fireEvent.click(screen.getByRole('radio', { name: /金边/ }));
  await waitFor(() => expect(updateProfile).toHaveBeenCalledWith(profile, { avatarFrameId: 'frame_gold' }));
  expect(onUpdate).toHaveBeenCalledWith(updated);
});

it('shows the equipped frame and clears it with the no-frame option', async () => {
  stubFrames();
  const current = { ...profile, avatarFrameId: 'frame_gold' };
  const cleared = { ...profile };
  const updateProfile = vi.fn(async () => cleared);
  const onUpdate = renderProfile(current, updateProfile);

  expect(await screen.findByText('头像框：金边')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '换头像框' }));
  fireEvent.click(await screen.findByRole('radio', { name: /无框/ }));

  await waitFor(() => expect(updateProfile).toHaveBeenCalledWith(current, { avatarFrameId: null }));
  expect(onUpdate).toHaveBeenCalledWith(cleared);
});