// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ProfilePage } from '../../src/features/account/ProfilePage';
import { profile } from '../fixtures/snapshots';

const frames = [{ id: 'frame_gold', name: '金边', url: '/api/avatar-frames/frame_gold/0123456789abcdef.png', disabled: false }];
const themes = [{
  id: 'bubble_gold', name: '花边信纸', url: '/api/bubble-themes/bubble_gold/0123456789abcdef.png',
  width: 325, height: 150, slice: { top: 50, right: 62, bottom: 40, left: 112 }, scaleBp: 620,
  textColor: '#294643', disabled: false,
}];

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('shows a read-only profile with the equipped frame and theme, and no inline editors', async () => {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/avatar-frames') return Response.json({ frames });
    if (path === '/api/bubble-themes') return Response.json({ themes });
    throw new Error(path);
  }));
  render(<ProfilePage profile={{ ...profile, avatarFrameId: 'frame_gold', bubbleThemeId: 'bubble_gold' }}
    onHome={() => {}} onSettings={() => {}} activeRoom={null} onResume={() => {}} />);

  expect(await screen.findByText('头像框：金边')).toBeTruthy();
  expect(await screen.findByText('气泡主题：花边信纸')).toBeTruthy();
  expect(screen.getByText('t***@example.com')).toBeTruthy();
  for (const name of ['更换头像', '换头像框', '气泡主题', '编辑昵称']) {
    expect(screen.queryByRole('button', { name })).toBeNull();
  }
});

it('routes the single settings entry to the settings page', async () => {
  const onSettings = vi.fn();
  render(<ProfilePage profile={profile} onHome={() => {}} onSettings={onSettings} activeRoom={null} onResume={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: /前往设置/ }));
  expect(onSettings).toHaveBeenCalledOnce();
});
