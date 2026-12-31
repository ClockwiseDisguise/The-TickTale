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

it('offers seven loading previews and saves random mode independently of the asset catalogs', async () => {
  stubCatalogs();
  const updated = { ...profile, loadingAnimation: 'random' as const };
  const updateProfile = vi.fn(async () => updated);
  const onUpdate = renderSettings(profile, updateProfile);
  const group = screen.getByRole('radiogroup', { name: '加载动画' });
  expect(group.querySelectorAll('svg[data-design]')).toHaveLength(7);
  expect(within(group).getByRole('radio', { checked: true, name: '翻页之书' })).toBeTruthy();
  fireEvent.click(within(group).getByRole('radio', { name: '随机' }));
  await waitFor(() => expect(onUpdate).toHaveBeenCalledWith(updated));
  expect(updateProfile).toHaveBeenCalledWith(profile, { loadingAnimation: 'random' });
});

it('keeps the saved loading animation when a new choice cannot be saved', async () => {
  stubCatalogs();
  const updateProfile = vi.fn(async () => { throw new Error('offline'); });
  const onUpdate = renderSettings({ ...profile, loadingAnimation: 'random' }, updateProfile);
  fireEvent.click(screen.getByRole('radio', { name: '命运沙漏' }));
  expect(await screen.findByText('加载动画保存失败，请稍后重试。')).toBeTruthy();
  expect(updateProfile).toHaveBeenCalledWith(expect.anything(), { loadingAnimation: 'glass' });
  expect(screen.getByRole('radio', { checked: true, name: '随机' })).toBeTruthy();
  expect(onUpdate).not.toHaveBeenCalled();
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

function stubCompactViewport() {
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    matches: query === '(max-width: 900px)', media: query,
    addEventListener() {}, removeEventListener() {},
  })));
}

function cardBackFixture(index: number) {
  return {
    id: `back_${index}`, name: `卡背${index}`, url: `/api/card-backs/back_${index}/0123456789abcdef.png`,
    width: 300, height: 420, disabled: false,
  };
}

it('shows compact option rows on mobile with the equipped choice first and the full catalog in the modal', async () => {
  stubCompactViewport();
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
  const manyFrames = Array.from({ length: 10 }, (_, index) => ({
    id: `frame_${index}`, name: `框${index}`, url: `/api/avatar-frames/frame_${index}/0123456789abcdef.png`, disabled: false,
  }));
  const manyThemes = Array.from({ length: 5 }, (_, index) => ({
    id: `bubble_${index}`, name: `气泡${index}`, url: `/api/bubble-themes/bubble_${index}/0123456789abcdef.png`,
    width: 325, height: 150, slice: { top: 50, right: 62, bottom: 40, left: 112 }, scaleBp: 620,
    textColor: '#294643', disabled: false,
  }));
  const manyCardBacks = Array.from({ length: 10 }, (_, index) => cardBackFixture(index));
  stubCatalogs({ frames: manyFrames, themes: manyThemes, cardBacks: manyCardBacks });
  renderSettings({ ...profile, avatarFrameId: 'frame_6', bubbleThemeId: 'bubble_4', cardBackId: 'back_5' }, vi.fn());

  const framesGroup = await screen.findByRole('radiogroup', { name: '头像框' });
  const frameChoices = within(framesGroup).getAllByRole('radio');
  expect(frameChoices).toHaveLength(8);
  expect(frameChoices[0]?.textContent).toMatch(/框6.*使用中/);
  expect(within(framesGroup).queryByText('框9')).toBeNull();

  const themesGroup = screen.getByRole('radiogroup', { name: '气泡主题' });
  const themeChoices = within(themesGroup).getAllByRole('radio');
  expect(themeChoices).toHaveLength(4);
  expect(themeChoices[0]?.textContent).toMatch(/气泡4.*使用中/);
  expect(within(themesGroup).queryByText('气泡3')).toBeNull();

  const cardBacksGroup = screen.getByRole('radiogroup', { name: '卡背' });
  const cardBackChoices = within(cardBacksGroup).getAllByRole('radio');
  expect(cardBackChoices).toHaveLength(8);
  expect(cardBackChoices[0]?.textContent).toMatch(/卡背5.*使用中/);
  expect(within(cardBacksGroup).queryByText('卡背9')).toBeNull();

  expect(document.querySelector('.settings-picker')).toBeNull();
  expect(screen.getAllByRole('button', { name: /查看全部/ })).toHaveLength(3);

  fireEvent.click(within(framesGroup.closest('section')!).getByRole('button', { name: /查看全部/ }));
  const dialog = await screen.findByRole('dialog', { name: '头像框' });
  expect(within(dialog).getAllByRole('radio')).toHaveLength(11);
  expect(within(dialog).getByRole('radio', { name: /框9/ })).toBeTruthy();
  expect(within(dialog).getByText('头像框会叠加在头像外圈，房间内所有人可见。')).toBeTruthy();
});

it('hides the show-all link when every mobile shortcut fits in the two rows', async () => {
  stubCompactViewport();
  stubCatalogs();
  renderSettings({ ...profile, avatarFrameId: 'frame_gold', bubbleThemeId: 'bubble_gold', cardBackId: 'back_dusk' }, vi.fn());

  const framesGroup = await screen.findByRole('radiogroup', { name: '头像框' });
  expect(within(framesGroup).getAllByRole('radio')[0]?.textContent).toMatch(/金边.*使用中/);
  const themesGroup = screen.getByRole('radiogroup', { name: '气泡主题' });
  expect(within(themesGroup).getAllByRole('radio')[0]?.textContent).toMatch(/花边信纸.*使用中/);
  const cardBacksGroup = screen.getByRole('radiogroup', { name: '卡背' });
  expect(within(cardBacksGroup).getAllByRole('radio')[0]?.textContent).toMatch(/暮色.*使用中/);
  expect(screen.queryByRole('button', { name: /查看全部/ })).toBeNull();
});
