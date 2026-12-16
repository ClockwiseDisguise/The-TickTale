// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { WelcomePage } from '../../src/features/welcome/WelcomePage';
import { TourStage } from '../../src/features/welcome/TourStage';
import type { ProfileTransport } from '../../src/features/account/profileTransport';
import type { UserProfile } from '../../src/shared/types';
import { profile as fixture } from '../fixtures/snapshots';
import { clearToasts, notify as showToast } from '../../src/shared/ui/useToast';
import { ToastViewport } from '../../src/shared/ui/ToastViewport';

const theme = {
  id: 'bubble_gold', name: '花边信纸', url: '/api/bubble-themes/bubble_gold/0123456789abcdef.png',
  width: 325, height: 150, slice: { top: 50, right: 62, bottom: 40, left: 112 }, scaleBp: 620,
  textColor: '#294643', disabled: false,
};
const frame = { id: 'frame_gold', name: '鎏金边', url: '/api/avatar-frames/frame_gold/0123456789abcdef.png', disabled: false };
const profile: UserProfile = { ...fixture, avatar: '/avatars/me.png' };
const themes = [theme];
const frames = [frame];

function stubMotion(reduce: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduce && query.includes('prefers-reduced-motion'),
    media: query,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => false,
  }));
}

let scrollIntoView: ReturnType<typeof vi.fn>;

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  scrollIntoView = vi.fn();
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView });
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/bubble-themes') return Response.json({ themes });
    if (path === '/api/avatar-frames') return Response.json({ frames });
    return Response.json({});
  }));
  stubMotion(false);
});
afterEach(() => { cleanup(); clearToasts(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function renderWelcome(locked = false) {
  const transport: ProfileTransport = { updateProfile: vi.fn(async (current, patch) => ({ ...current, ...patch })) };
  const onUpdate = vi.fn();
  const notify = vi.fn(showToast);
  const handlers = { onStay: vi.fn(), onBack: vi.fn() };
  render(<><WelcomePage profile={profile} transport={transport} onUpdate={onUpdate} notify={notify} locked={locked} {...handlers} /><ToastViewport /></>);
  return { transport, onUpdate, notify, ...handlers };
}

const next = () => screen.getByRole('button', { name: /下一步/ });
function openTable() {
  vi.useFakeTimers();
  try {
    for (const name of ['死亡', '身份', '昼夜']) {
      fireEvent.click(screen.getByRole('button', { name }));
      fireEvent.click(screen.getByRole('button', { name: /返回钟楼|进入圆桌/ }));
    }
    act(() => { vi.advanceTimersByTime(1400); });
  } finally {
    vi.useRealTimers();
  }
}
function spotlightNext(times: number) { for (let i = 0; i < times; i += 1) fireEvent.click(next()); }

it('only shows the stars and the back link on replay', () => {
  const handlers = renderWelcome();
  expect(screen.getByRole('heading', { name: '欢迎来到钟楼。' })).toBeTruthy();

  expect(screen.queryByRole('button', { name: /进入大厅|开始向导|钟声|跳过向导/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '返回上一页' }));
  expect(handlers.onBack).toHaveBeenCalledOnce();
});

it('updates the tutorial viewer name and avatar through the real read-only table preview', () => {
  const { container, rerender } = render(<TourStage profile={profile} panel="vote" />);
  const self = () => container.querySelector<HTMLButtonElement>('button[aria-label^="1号，"]')!;
  expect(self().getAttribute('aria-label')).toContain(profile.displayName);
  expect(self().querySelector('img')?.getAttribute('src')).toBe(profile.avatar);
  expect(container.querySelector('.welcome-stage')?.hasAttribute('inert')).toBe(true);
  const changed = { ...profile, displayName: '新来的旅人', avatar: '/avatars/changed.png' };
  rerender(<TourStage profile={changed} panel="vote" />);
  expect(self().getAttribute('aria-label')).toContain(changed.displayName);
  expect(self().querySelector('img')?.getAttribute('src')).toBe(changed.avatar);
});

it('switches the read-only live preview to the panel targeted by each spotlight step', () => {
  renderWelcome();
  openTable();
  const stage = document.querySelector('.welcome-stage')!;
  expect(stage.hasAttribute('inert')).toBe(true);
  for (const [index, target] of ['seats', 'tabs', 'role', 'vote', 'chat', 'logs'].entries()) {
    expect(stage.querySelector(`[data-tour="${target}"]`), target).not.toBeNull();
    expect(screen.getByText(`步骤 ${index + 1} / 6`)).toBeTruthy();
    if (target === 'vote') expect(stage.querySelector('[data-tour="vote"]')?.textContent).toContain('处决门槛');
    spotlightNext(1);
  }
  expect(screen.getByRole('heading', { name: '昼夜交替，钟声为界' })).toBeTruthy();
});

it('steps the spotlight with arrow keys and skips with escape', () => {
  const handlers = renderWelcome();
  openTable();
  fireEvent.keyDown(document, { key: 'ArrowRight' });
  expect(screen.getByRole('heading', { name: '右侧页签' })).toBeTruthy();
  fireEvent.keyDown(document, { key: 'ArrowLeft' });
  expect(screen.getByRole('heading', { name: '圆桌与座位' })).toBeTruthy();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(handlers.onStay).toHaveBeenCalledOnce();
});

it('announces six steps and moves focus to each panel heading', () => {
  renderWelcome();
  openTable();
  expect(screen.getByText('第 2 步，共 6 步：读懂这张桌子')).toBeTruthy();
  expect(document.querySelector('[aria-current="step"]')?.textContent).toBe('02');

  spotlightNext(6);
  expect(screen.getByText('第 3 步，共 6 步：昼夜交替')).toBeTruthy();
  expect(document.activeElement?.textContent).toContain('昼夜交替，钟声为界');

  fireEvent.click(next());
  expect(screen.getByRole('heading', { name: '你的模样' })).toBeTruthy();
});

it('edits the avatar, avatar frame, bubble theme and mascot inside the guide', async () => {
  const { transport, onUpdate, notify } = renderWelcome();
  openTable();
  spotlightNext(7);

  expect(await screen.findByRole('heading', { name: '你的模样' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '头像框' })).toBeTruthy();
  expect(screen.getByText('Live2D 看板娘')).toBeTruthy();

  const bubble = await screen.findByRole('radio', { name: /花边信纸/ });
  fireEvent.click(bubble);
  const updated = { ...profile, bubbleThemeId: 'bubble_gold' };
  await waitFor(() => expect(transport.updateProfile).toHaveBeenCalledWith(profile, { bubbleThemeId: 'bubble_gold' }));
  expect(onUpdate).toHaveBeenCalledWith(updated);

  const frameOption = await screen.findByRole('radio', { name: /鎏金边/ });
  fireEvent.click(frameOption);
  const framed = { ...profile, avatarFrameId: 'frame_gold' };
  await waitFor(() => expect(transport.updateProfile).toHaveBeenCalledWith(profile, { avatarFrameId: 'frame_gold' }));
  expect(onUpdate).toHaveBeenCalledWith(framed);

  fireEvent.change(screen.getByLabelText('选择头像图片'), {
    target: { files: [new File(['notes'], 'notes.txt', { type: 'text/plain' })] },
  });
  expect(notify).toHaveBeenCalledWith('仅支持 JPG/PNG/GIF/WebP 格式', 'error');
});

it('keeps step five explanatory and enters a lobby from the last step', () => {
  const handlers = renderWelcome();
  openTable();
  spotlightNext(7);
  fireEvent.click(next());
  expect(screen.getByRole('heading', { name: '一起入座' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /去好友页/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /前往设置/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /进入百科/ })).toBeNull();

  fireEvent.click(next());
  expect(screen.getByRole('heading', { name: '钟楼已为你留好座位' })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: /星空大厅/ }));
  expect(localStorage.getItem('ticktale.lobby.view')).toBe('3d');
  expect(handlers.onStay).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: /经典大厅/ }));
  expect(localStorage.getItem('ticktale.lobby.view')).toBe('2d');
  expect(handlers.onStay).toHaveBeenCalledTimes(2);
});

it('shows a failed appearance save outside the guide card without adding a success notice', async () => {
  const { transport } = renderWelcome();
  vi.mocked(transport.updateProfile).mockRejectedValueOnce(new TypeError('offline'));
  openTable();
  spotlightNext(7);
  fireEvent.click(await screen.findByRole('radio', { name: /花边信纸/ }));
  const message = '气泡主题更换失败，请检查网络后重试。';
  expect(await screen.findByText(message)).toBeTruthy();
  expect(within(screen.getByRole('main')).queryByText(message)).toBeNull();
  expect((screen.getByRole('radio', { name: /花边信纸/ }) as HTMLButtonElement).disabled).toBe(false);
});

it('locks all exits for a first visit until lobby selection', () => {
  const handlers = renderWelcome(true);
  expect(screen.getAllByRole('button')).toHaveLength(3);
  openTable();
  expect(screen.queryByRole('button', { name: '跳过向导' })).toBeNull();
  fireEvent.keyDown(document, { key: 'Escape' });
  spotlightNext(6);
  for (let i = 0; i < 3; i++) {
    expect(screen.queryByRole('button', { name: '跳过向导' })).toBeNull();
    fireEvent.click(next());
  }
  expect(handlers.onStay).not.toHaveBeenCalled();
  expect(handlers.onBack).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /经典大厅/ }));
  expect(handlers.onStay).toHaveBeenCalledOnce();
});

it('counts distinct stars, restores keyboard focus and enters after all three', async () => {
  stubMotion(true);
  renderWelcome(true);
  for (const name of ['死亡', '死亡', '身份', '昼夜']) {
    const point = screen.getByRole('button', { name: new RegExp(name) });
    fireEvent.click(point);
    const story = screen.getByRole('button', { name: /返回钟楼|进入圆桌/ });
    if (name === '死亡') {
      fireEvent.keyDown(story, { key: 'Escape' });
      expect(document.activeElement).toBe(point);
      expect(screen.getByText(/1 \/ 3/)).toBeTruthy();
    } else fireEvent.click(story);
  }
  expect(await screen.findByRole('heading', { name: '圆桌与座位' })).toBeTruthy();
});

it('keeps back and skip available between steps', () => {
  const handlers = renderWelcome();
  openTable();
  spotlightNext(6);
  fireEvent.click(screen.getByRole('button', { name: '跳过向导' }));
  expect(handlers.onStay).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: /上一步/ }));
  expect(screen.getByRole('heading', { name: '读懂这张桌子' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '圆桌与座位' })).toBeTruthy();
});

it('scrolls without smoothing when reduced motion is on', () => {
  stubMotion(true);
  renderWelcome();
  openTable();
  expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });
  expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'auto' });
});

it('renders when matchMedia is unavailable', () => {
  vi.stubGlobal('matchMedia', undefined);
  renderWelcome();
  openTable();
  expect(screen.getByRole('heading', { name: '读懂这张桌子' })).toBeTruthy();
});
