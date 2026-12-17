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
import { installReduceMotion, prefersReducedMotion, REDUCE_MOTION_KEY, REDUCED_MOTION_QUERY } from '../../src/shared/motionPreference';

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

afterEach(() => {
  cleanup(); clearToasts(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  localStorage.removeItem(REDUCE_MOTION_KEY);
  delete document.documentElement.dataset.reduceMotion;
});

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

const appearanceChoices = [
  { field: 'avatarFrameId', id: 'frame_gold', group: '头像框', selected: /金边/, disabled: /旧框/, clear: /无框/ },
  { field: 'bubbleThemeId', id: 'bubble_gold', group: '气泡主题', selected: /花边信纸/, disabled: /旧气泡/, clear: /原生气泡/ },
  { field: 'cardBackId', id: 'back_dusk', group: '卡背', selected: /暮色/, disabled: /旧卡背/, clear: /内置卡背/ },
] as const;

it.each(appearanceChoices)('blocks disabled $field choices and saves the selected item', async ({ field, id, group, selected, disabled }) => {
  stubCatalogs();
  const updated = { ...profile, [field]: id };
  const updateProfile = vi.fn(async () => updated);
  const onUpdate = renderSettings(profile, updateProfile);

  const choice = await screen.findByRole('radio', { name: selected });
  expect((screen.getByRole('radio', { name: disabled }) as HTMLButtonElement).disabled).toBe(true);
  if (field !== 'bubbleThemeId') expect(within(screen.getByRole('radiogroup', { name: group })).getByText('已停用')).toBeTruthy();
  fireEvent.click(choice);
  await waitFor(() => expect(updateProfile).toHaveBeenCalledWith(profile, { [field]: id }));
  expect(onUpdate).toHaveBeenCalledWith(updated);
});

it.each(appearanceChoices)('clears the equipped $field with its native option', async ({ field, id, clear }) => {
  stubCatalogs();
  const current = { ...profile, [field]: id };
  const cleared = { ...profile };
  const updateProfile = vi.fn(async () => cleared);
  const onUpdate = renderSettings(current, updateProfile);

  fireEvent.click(await screen.findByRole('radio', { name: clear }));
  await waitFor(() => expect(updateProfile).toHaveBeenCalledWith(current, { [field]: null }));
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

it('toggles the reduced motion preference and marks the document', () => {
  stubCatalogs();
  const stop = installReduceMotion();
  try {
    renderSettings(profile, vi.fn());
    fireEvent.click(screen.getByRole('tab', { name: '显示' }));
    const toggle = screen.getByRole('switch', { name: '减少动态效果' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(prefersReducedMotion()).toBe(false);

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(localStorage.getItem(REDUCE_MOTION_KEY)).toBe('on');
    expect(document.documentElement.dataset.reduceMotion).toBe('true');
    expect(prefersReducedMotion()).toBe(true);

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(localStorage.getItem(REDUCE_MOTION_KEY)).toBe('off');
    expect(document.documentElement.dataset.reduceMotion).toBeUndefined();
    expect(prefersReducedMotion()).toBe(false);
  } finally {
    stop();
  }
});

it('treats the system reduced motion preference as always on', () => {
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    matches: query === REDUCED_MOTION_QUERY,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })));
  localStorage.setItem(REDUCE_MOTION_KEY, 'off');
  expect(prefersReducedMotion()).toBe(true);
});
