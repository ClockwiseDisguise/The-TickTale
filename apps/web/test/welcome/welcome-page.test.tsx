// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { WelcomePage } from '../../src/features/welcome/WelcomePage';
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
  const handlers = {
    onStart: vi.fn(), onStay: vi.fn(), onBack: vi.fn(),
    onWiki: vi.fn(), onFriends: vi.fn(), onSettings: vi.fn(),
  };
  render(<><WelcomePage profile={profile} transport={transport} onUpdate={onUpdate} notify={notify} locked={locked} {...handlers} /><ToastViewport /></>);
  return { transport, onUpdate, notify, ...handlers };
}

const next = () => screen.getByRole('button', { name: /下一步/ });
const openTable = () => fireEvent.click(screen.getByRole('button', { name: /开始向导/ }));
function spotlightNext(times: number) { for (let i = 0; i < times; i += 1) fireEvent.click(next()); }

it('introduces the game and keeps every exit on the prologue', () => {
  const handlers = renderWelcome();
  expect(screen.getByRole('heading', { name: '欢迎来到钟楼。' })).toBeTruthy();
  expect(screen.getByText(/《血染钟楼》是一款围绕身份、信息与推理展开的阵营桌游/)).toBeTruthy();
  expect(screen.getByText('5–15 人')).toBeTruthy();
  expect(screen.getByText('1 名说书人')).toBeTruthy();
  expect(screen.getByText('钟声将响，静候入座。')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: '开始游戏' }));
  expect(handlers.onStart).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: '直接进入大厅' }));
  expect(handlers.onStay).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: '返回上一页' }));
  expect(handlers.onBack).toHaveBeenCalledOnce();
});

it('walks the table spotlight and swaps the live panel for each stop', () => {
  renderWelcome();
  openTable();
  expect(screen.getByRole('heading', { name: '读懂这张桌子' })).toBeTruthy();
  const stage = document.querySelector('.welcome-stage');
  expect(stage?.hasAttribute('inert')).toBe(true);
  expect(stage?.querySelector('[data-tour="seats"]')).toBeTruthy();
  expect(document.querySelector('[data-tour="role"]')).toBeTruthy();
  expect(document.querySelector('[data-tour="chat"]')).toBeNull();
  expect(screen.getByText('步骤 1 / 5')).toBeTruthy();
  expect(screen.getByRole('heading', { name: '圆桌与座位' })).toBeTruthy();
  expect(screen.getByText(/座位以环形或列表排布/)).toBeTruthy();

  spotlightNext(1);
  expect(screen.getByRole('heading', { name: '我的角色' })).toBeTruthy();
  expect(document.querySelector('[data-tour="role"]')).toBeTruthy();

  spotlightNext(1);
  expect(screen.getByRole('heading', { name: '聊天' })).toBeTruthy();
  const chat = document.querySelector('[data-tour="chat"]');
  expect(chat).toBeTruthy();
  expect(within(chat as HTMLElement).getByRole('heading', { name: '大群聊' })).toBeTruthy();

  spotlightNext(1);
  const callout = document.querySelector('.spotlight__callout') as HTMLElement;
  expect(within(callout).getByRole('heading', { name: '提名与投票' })).toBeTruthy();
  const vote = document.querySelector('[data-tour="vote"]');
  expect(vote).toBeTruthy();
  expect(within(vote as HTMLElement).getByText('待处决最低票数')).toBeTruthy();

  spotlightNext(1);
  expect(screen.getByRole('heading', { name: '日志' })).toBeTruthy();
  expect(document.querySelector('[data-tour="logs"]')).toBeTruthy();
  expect(screen.getByText('第一夜 · 夜晚')).toBeTruthy();

  spotlightNext(1);
  expect(screen.getByRole('heading', { name: '昼夜交替，钟声为界' })).toBeTruthy();
  for (const title of ['白昼与黑夜', '提名与投票', '死亡不是退场', '信息未必为真', '胜负如何决定']) {
    expect(screen.getByRole('heading', { name: title })).toBeTruthy();
  }
  expect(screen.getByRole('button', { name: '敲响钟声' })).toBeTruthy();
  expect(screen.getByText(/赞成票达到当前存活人数一半（向上取整）/)).toBeTruthy();
  expect(screen.getByText(/整局唯一 1 次死亡票/)).toBeTruthy();
});

it('steps the spotlight with arrow keys and skips with escape', () => {
  const handlers = renderWelcome();
  openTable();
  fireEvent.keyDown(document, { key: 'ArrowRight' });
  expect(screen.getByRole('heading', { name: '我的角色' })).toBeTruthy();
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

  spotlightNext(5);
  expect(screen.getByText('第 3 步，共 6 步：昼夜交替')).toBeTruthy();
  expect(document.activeElement?.textContent).toContain('昼夜交替，钟声为界');

  fireEvent.click(next());
  expect(screen.getByRole('heading', { name: '你的模样' })).toBeTruthy();
});

it('edits the avatar, avatar frame, bubble theme and mascot inside the guide', async () => {
  const { transport, onUpdate, notify } = renderWelcome();
  openTable();
  spotlightNext(6);

  expect(await screen.findByRole('heading', { name: '你的模样' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '头像框' })).toBeTruthy();
  expect(screen.getByText('Live2D 看板娘')).toBeTruthy();
  expect(document.querySelector('.welcome-stage--compact')).toBeTruthy();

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

it('links to friends, settings and the wiki, then closes the guide', () => {
  const handlers = renderWelcome();
  openTable();
  spotlightNext(6);
  fireEvent.click(next());
  expect(screen.getByRole('heading', { name: '一起入座' })).toBeTruthy();
  for (const title of ['好友', 'AI 玩家与 AI 说书', '钟楼 Wiki']) {
    expect(screen.getByRole('heading', { name: title })).toBeTruthy();
  }
  fireEvent.click(screen.getByRole('button', { name: /去好友页/ }));
  fireEvent.click(screen.getByRole('button', { name: /前往设置/ }));
  fireEvent.click(screen.getByRole('button', { name: /进入百科/ }));
  expect(handlers.onFriends).toHaveBeenCalledOnce();
  expect(handlers.onSettings).toHaveBeenCalledOnce();
  expect(handlers.onWiki).toHaveBeenCalledOnce();

  fireEvent.click(next());
  expect(screen.getByRole('heading', { name: '钟楼已为你留好座位' })).toBeTruthy();
  expect(screen.getByText('了解善良与邪恶阵营的胜负条件')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /开始我的第一局/ }));
  fireEvent.click(screen.getByRole('button', { name: '留在大厅' }));
  fireEvent.click(screen.getByRole('button', { name: /查看规则百科/ }));
  expect(handlers.onStart).toHaveBeenCalledOnce();
  expect(handlers.onStay).toHaveBeenCalledOnce();
  expect(handlers.onWiki).toHaveBeenCalledTimes(2);
});

it('shows a failed appearance save outside the guide card without adding a success notice', async () => {
  const { transport } = renderWelcome();
  vi.mocked(transport.updateProfile).mockRejectedValueOnce(new TypeError('offline'));
  openTable();
  spotlightNext(6);
  fireEvent.click(await screen.findByRole('radio', { name: /花边信纸/ }));
  const message = '气泡主题更换失败，请检查网络后重试。';
  expect(await screen.findByText(message)).toBeTruthy();
  expect(within(screen.getByRole('main')).queryByText(message)).toBeNull();
  expect((screen.getByRole('radio', { name: /花边信纸/ }) as HTMLButtonElement).disabled).toBe(false);
});

it('locks every exit until the first-visit guide reaches the last step', () => {
  const handlers = renderWelcome(true);
  expect(screen.getByRole('button', { name: /开始向导/ })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '返回上一页' })).toBeNull();
  expect(screen.queryByRole('button', { name: '开始游戏' })).toBeNull();
  expect(screen.queryByRole('button', { name: '直接进入大厅' })).toBeNull();

  openTable();
  expect(screen.queryByRole('button', { name: '跳过向导' })).toBeNull();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(handlers.onStay).not.toHaveBeenCalled();
  expect(screen.getByRole('heading', { name: '读懂这张桌子' })).toBeTruthy();

  spotlightNext(5);
  expect(screen.getByRole('heading', { name: '昼夜交替，钟声为界' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '跳过向导，回到大厅' })).toBeNull();

  fireEvent.click(next());
  fireEvent.click(next());
  expect(screen.getByRole('heading', { name: '一起入座' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /去好友页/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /前往设置/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /进入百科/ })).toBeNull();

  fireEvent.click(next());
  expect(screen.getByRole('heading', { name: '钟楼已为你留好座位' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /开始我的第一局/ }));
  fireEvent.click(screen.getByRole('button', { name: '留在大厅' }));
  expect(handlers.onStart).toHaveBeenCalledOnce();
  expect(handlers.onStay).toHaveBeenCalledOnce();
});

it('keeps back and skip available between steps', () => {
  const handlers = renderWelcome();
  openTable();
  spotlightNext(5);
  fireEvent.click(screen.getByRole('button', { name: '跳过向导，回到大厅' }));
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
