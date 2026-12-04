// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SettingsPage } from '../../src/features/account/SettingsPage';
import type { ProfileTransport } from '../../src/features/account/profileTransport';
import { HttpFailure } from '../../src/shared/network';
import type { UserProfile } from '../../src/shared/types';
import { profile } from '../fixtures/snapshots';
import { clearToasts, notify } from '../../src/shared/ui/useToast';
import { ToastViewport } from '../../src/shared/ui/ToastViewport';

const frames = [
  { id: 'frame_gold', name: '金边', url: '/api/avatar-frames/frame_gold/0123456789abcdef.png', disabled: false },
  { id: 'frame_old', name: '旧框', url: '/api/avatar-frames/frame_old/0123456789abcdef.png', disabled: true },
];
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

const cardBacks = [
  { id: 'back_dusk', name: '暮色', url: '/api/card-backs/back_dusk/0123456789abcdef.png', width: 300, height: 420, disabled: false },
  { id: 'back_old', name: '旧卡背', url: '/api/card-backs/back_old/0123456789abcdef.webp', width: 300, height: 420, disabled: true },
];

afterEach(() => { cleanup(); clearToasts(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function stubCatalogs(overrides: { frames?: unknown; themes?: unknown; cardBacks?: unknown } = {}) {
  const fetcher = vi.fn(async (path: string) => {
    if (path === '/api/avatar-frames') return Response.json({ frames: overrides.frames ?? frames });
    if (path === '/api/bubble-themes') return Response.json({ themes: overrides.themes ?? themes });
    if (path === '/api/card-backs') return Response.json({ cardBacks: overrides.cardBacks ?? cardBacks });
    throw new Error(`Unexpected request: ${path}`);
  });
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}

function renderSettings(current: UserProfile, updateProfile: ProfileTransport['updateProfile']) {
  const onUpdate = vi.fn();
  render(<><SettingsPage profile={current} transport={{ updateProfile }} onUpdate={onUpdate} onHome={() => {}} notify={notify} /><ToastViewport /></>);
  return onUpdate;
}

it('shows the frame grid by default, blocks disabled frames and saves the chosen frame', async () => {
  stubCatalogs();
  const updated = { ...profile, avatarFrameId: 'frame_gold' };
  const updateProfile = vi.fn(async () => updated);
  const onUpdate = renderSettings(profile, updateProfile);

  expect(await screen.findByRole('radio', { name: /金边/ })).toBeTruthy();
  expect((screen.getByRole('radio', { name: /旧框/ }) as HTMLButtonElement).disabled).toBe(true);
  expect(within(screen.getByRole('radiogroup', { name: '头像框' })).getByText('已停用')).toBeTruthy();

  fireEvent.click(screen.getByRole('radio', { name: /金边/ }));
  await waitFor(() => expect(updateProfile).toHaveBeenCalledWith(profile, { avatarFrameId: 'frame_gold' }));
  expect(onUpdate).toHaveBeenCalledWith(updated);
});

it('clears the equipped frame with the no-frame option', async () => {
  stubCatalogs();
  const current = { ...profile, avatarFrameId: 'frame_gold' };
  const cleared = { ...profile };
  const updateProfile = vi.fn(async () => cleared);
  const onUpdate = renderSettings(current, updateProfile);

  fireEvent.click(await screen.findByRole('radio', { name: /无框/ }));
  await waitFor(() => expect(updateProfile).toHaveBeenCalledWith(current, { avatarFrameId: null }));
  expect(onUpdate).toHaveBeenCalledWith(cleared);
});

it('lists bubble themes, blocks disabled ones and saves the chosen theme', async () => {
  stubCatalogs();
  const updated = { ...profile, bubbleThemeId: 'bubble_gold' };
  const updateProfile = vi.fn(async () => updated);
  const onUpdate = renderSettings(profile, updateProfile);

  expect(await screen.findByRole('radio', { name: /花边信纸/ })).toBeTruthy();
  expect((screen.getByRole('radio', { name: /旧气泡/ }) as HTMLButtonElement).disabled).toBe(true);

  fireEvent.click(screen.getByRole('radio', { name: /花边信纸/ }));
  await waitFor(() => expect(updateProfile).toHaveBeenCalledWith(profile, { bubbleThemeId: 'bubble_gold' }));
  expect(onUpdate).toHaveBeenCalledWith(updated);
});

it('restores the native bubble with the clear option', async () => {
  stubCatalogs();
  const current = { ...profile, bubbleThemeId: 'bubble_gold' };
  const cleared = { ...profile };
  const updateProfile = vi.fn(async () => cleared);
  const onUpdate = renderSettings(current, updateProfile);

  fireEvent.click(await screen.findByRole('radio', { name: /原生气泡/ }));
  await waitFor(() => expect(updateProfile).toHaveBeenCalledWith(current, { bubbleThemeId: null }));
  expect(onUpdate).toHaveBeenCalledWith(cleared);
});

it('explains a removed theme and reloads the catalog', async () => {
  const fetcher = stubCatalogs();
  const updateProfile = vi.fn(async () => { throw new HttpFailure('gone', 404, 'bubble-theme-not-found'); });
  renderSettings({ ...profile, bubbleThemeId: 'bubble_gold' }, updateProfile);

  fireEvent.click(await screen.findByRole('radio', { name: /原生气泡/ }));
  expect(await screen.findByText('这个气泡主题已不存在，请重新选择。')).toBeTruthy();
  expect(within(screen.getByRole('tabpanel')).queryByText('这个气泡主题已不存在，请重新选择。')).toBeNull();
  await waitFor(() => expect(fetcher.mock.calls.filter(([path]) => path === '/api/bubble-themes')).toHaveLength(2));
});

it('lists card backs, blocks disabled ones and saves the chosen card back', async () => {
  stubCatalogs();
  const updated = { ...profile, cardBackId: 'back_dusk' };
  const updateProfile = vi.fn(async () => updated);
  const onUpdate = renderSettings(profile, updateProfile);

  expect(await screen.findByRole('radio', { name: /暮色/ })).toBeTruthy();
  expect((screen.getByRole('radio', { name: /旧卡背/ }) as HTMLButtonElement).disabled).toBe(true);
  expect(within(screen.getByRole('radiogroup', { name: '卡背' })).getByText('已停用')).toBeTruthy();

  fireEvent.click(screen.getByRole('radio', { name: /暮色/ }));
  await waitFor(() => expect(updateProfile).toHaveBeenCalledWith(profile, { cardBackId: 'back_dusk' }));
  expect(onUpdate).toHaveBeenCalledWith(updated);
});

it('restores the built-in card back with the clear option', async () => {
  stubCatalogs();
  const current = { ...profile, cardBackId: 'back_dusk' };
  const cleared = { ...profile };
  const updateProfile = vi.fn(async () => cleared);
  const onUpdate = renderSettings(current, updateProfile);

  fireEvent.click(await screen.findByRole('radio', { name: /内置卡背/ }));
  await waitFor(() => expect(updateProfile).toHaveBeenCalledWith(current, { cardBackId: null }));
  expect(onUpdate).toHaveBeenCalledWith(cleared);
});

it('explains a removed card back and reloads the catalog', async () => {
  const fetcher = stubCatalogs();
  const updateProfile = vi.fn(async () => { throw new HttpFailure('gone', 404, 'card-back-not-found'); });
  renderSettings({ ...profile, cardBackId: 'back_dusk' }, updateProfile);

  fireEvent.click(await screen.findByRole('radio', { name: /内置卡背/ }));
  expect(await screen.findByText('这张卡背已不存在，请重新选择。')).toBeTruthy();
  expect(within(screen.getByRole('tabpanel')).queryByText('这张卡背已不存在，请重新选择。')).toBeNull();
  await waitFor(() => expect(fetcher.mock.calls.filter(([path]) => path === '/api/card-backs')).toHaveLength(2));
});

it('offers a retry when the frame catalog fails to load', async () => {
  let attempts = 0;
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/avatar-frames') {
      attempts += 1;
      if (attempts === 1) throw new Error('offline');
      return Response.json({ frames: [frames[0]] });
    }
    if (path === '/api/bubble-themes') return Response.json({ themes: [] });
    if (path === '/api/card-backs') return Response.json({ cardBacks: [] });
    throw new Error(path);
  }));
  renderSettings(profile, vi.fn());

  expect((await screen.findByRole('alert')).textContent).toContain('暂时无法读取头像框列表');
  fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
  expect(await screen.findByRole('radio', { name: /金边/ })).toBeTruthy();
});
