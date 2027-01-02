// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { LobbyPage3D } from '../../src/features/lobby3d/LobbyPage3D';
import { loadIconCanvases } from '../../src/features/lobby3d/iconTextures';
import type { WheelSceneOptions } from '../../src/features/lobby3d/scene';
import { profile } from '../fixtures/snapshots';

const scene = vi.hoisted(() => ({
  activate: vi.fn(() => ({ x: 20, y: -15 })),
  pushThrough: vi.fn(),
  reset: vi.fn(),
  destroy: vi.fn(),
}));
const createScene = vi.hoisted(() => vi.fn((_host: HTMLElement, options: WheelSceneOptions) => {
  options.onReady?.();
  return scene;
}));
vi.mock('../../src/features/lobby3d/iconTextures', () => ({
  loadIconCanvases: vi.fn(async (ids: string[]) => new Map(ids.map(id => [id, document.createElement('canvas')]))),
}));
vi.mock('../../src/features/lobby3d/scene', () => ({ createWheelScene: createScene }));
vi.mock('../../src/features/lobby3d/inscription', () => ({ createInscription: () => undefined }));
beforeEach(() => { vi.stubGlobal('WebGL2RenderingContext', class {}); });
afterEach(() => { cleanup(); localStorage.removeItem('ticktale.locale'); vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it('goes straight to the list without preparing the scene on devices without WebGL 2', () => {
  vi.stubGlobal('WebGL2RenderingContext', undefined);
  const { container } = render(<LobbyPage3D profile={profile} activeRoom={null}
    onNavigate={vi.fn()} onResume={vi.fn()} onLogout={vi.fn()} />);
  expect(container.querySelector('main.is-fallback')).toBeTruthy();
  expect(loadIconCanvases).not.toHaveBeenCalled();
  expect(createScene).not.toHaveBeenCalled();
});

it('lights the moon ring with scene progress and fades only after readiness', async () => {
  vi.useFakeTimers();
  createScene.mockReturnValueOnce(scene);
  const { container } = render(<LobbyPage3D profile={profile} activeRoom={null}
    onNavigate={vi.fn()} onResume={vi.fn()} onLogout={vi.fn()} />);
  const bar = screen.getByRole('progressbar');
  expect(bar.querySelector('svg')?.dataset.design).toBe('book');
  const light = container.querySelector<HTMLElement>('.lobby3d-loading__light')!;
  expect(light.style.getPropertyValue('--lit')).toBe('0%');
  expect(bar.getAttribute('aria-valuenow')).toBe('0');
  await act(async () => { await vi.dynamicImportSettled(); });
  const options = createScene.mock.calls[0]![1];
  act(() => vi.advanceTimersByTime(500));
  expect(bar.textContent).toContain('50%');
  act(() => options.onProgress(1, 2));
  act(() => vi.advanceTimersByTime(500));
  expect(bar.getAttribute('aria-valuenow')).toBe('75');
  expect(light.style.getPropertyValue('--lit')).toBe('75%');
  act(() => options.onReady());
  act(() => vi.advanceTimersByTime(150));
  expect(bar.textContent).toContain('100%');
  expect(light.style.getPropertyValue('--lit')).toBe('100%');
  act(() => vi.advanceTimersByTime(200));
  expect(screen.queryByRole('progressbar')).toBeNull();
});

it('expires the entire loading attempt if scene preparation stalls', async () => {
  vi.useFakeTimers();
  let release!: () => void;
  vi.mocked(loadIconCanvases).mockImplementationOnce(ids => new Promise(resolve => {
    release = () => resolve(new Map(ids.map(id => [id, document.createElement('canvas')])));
  }));
  const { container } = render(<LobbyPage3D profile={profile} activeRoom={null}
    onNavigate={vi.fn()} onResume={vi.fn()} onLogout={vi.fn()} />);
  act(() => vi.advanceTimersByTime(12_000));
  expect(container.querySelector('main.is-fallback')).toBeTruthy();
  await act(async () => { release(); await vi.dynamicImportSettled(); });
  expect(createScene).not.toHaveBeenCalled();
});

it.each(['error', 'timeout'])('keeps every lobby entry reachable after a texture %s', async failure => {
  vi.useFakeTimers();
  createScene.mockReturnValueOnce(scene);
  const { container, unmount } = render(<LobbyPage3D profile={{ ...profile, role: 'user' }} activeRoom={null}
    onNavigate={vi.fn()} onResume={vi.fn()} onLogout={vi.fn()} />);
  await act(async () => { await vi.dynamicImportSettled(); });
  const options = createScene.mock.calls[0]![1];
  act(() => {
    if (failure === 'error') options.onError();
    else vi.advanceTimersByTime(12_000);
  });
  expect(container.querySelector('main.is-fallback')).toBeTruthy();
  expect(scene.destroy).toHaveBeenCalledOnce();
  act(() => options.onReady());
  expect(container.querySelector('main.is-fallback')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '剧本工坊' }));
  expect(screen.getByRole('dialog', { name: '剧本工坊' })).toBeTruthy();
  unmount();
  expect(scene.destroy).toHaveBeenCalledOnce();
});

async function openDetail() {
  const navigate = vi.fn();
  render(<LobbyPage3D profile={{ ...profile, role: 'user' }} activeRoom={null}
    onNavigate={navigate} onResume={vi.fn()} onLogout={vi.fn()} />);
  await vi.waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
  const menu = screen.getByRole('navigation', { name: '星空大厅入口' });
  const trigger = within(menu).getByRole('button', { name: '联机对局' });
  trigger.focus();
  fireEvent.click(trigger);
  return { navigate, trigger };
}

it('keeps the language picker off the lobby and syncs changes from another tab without rebuilding the scene', async () => {
  await openDetail();
  const detail = screen.getByRole('dialog', { name: '联机对局' });
  expect(screen.queryByRole('combobox', { name: /语言/ })).toBeNull();
  localStorage.setItem('ticktale.locale', 'en');
  act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'ticktale.locale' })); });
  expect(screen.getByRole('dialog', { name: 'Play online' })).toBe(detail);
  expect(within(detail).getByRole('button', { name: 'Create or join' })).toBeTruthy();
  expect(scene.destroy).not.toHaveBeenCalled();
  expect(loadIconCanvases).toHaveBeenCalledOnce();
});

it('switches available entries without restarting the scene and runs the active action', async () => {
  const { navigate } = await openDetail();
  const rail = within(screen.getByRole('navigation', { name: '切换大厅入口' }));
  expect(rail.queryByText(/返回房间|后台管理|线下说书|单人模拟/)).toBeNull();
  fireEvent.click(rail.getByText('好友'));
  expect(screen.getByRole('dialog', { name: '好友' })).toBeTruthy();
  const dock = within(screen.getByRole('navigation', { name: '相邻入口' }));
  fireEvent.click(dock.getByRole('button', { name: '钟楼百科' }));
  expect(scene.activate).toHaveBeenCalledTimes(1);
  vi.useFakeTimers();
  const enter = screen.getByRole('button', { name: '进入百科' });
  fireEvent.click(enter);
  fireEvent.click(enter);
  fireEvent.keyDown(document, { key: 'Escape' });
  fireEvent.keyDown(document, { key: 'ArrowLeft' });
  expect(scene.pushThrough).toHaveBeenCalledOnce();
  expect(scene.reset).not.toHaveBeenCalled();
  expect(navigate).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1000));
  expect(navigate).toHaveBeenCalledOnce();
  expect(navigate).toHaveBeenCalledWith('wiki');
  expect(scene.reset).toHaveBeenCalledOnce();
});

it('skips the camera push for reduced motion', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('prefers-reduced-motion') }));
  const { navigate } = await openDetail();
  fireEvent.click(document.querySelector('.lobby3d-detail__cta')!);
  expect(scene.pushThrough).not.toHaveBeenCalled();
  expect(navigate).toHaveBeenCalledWith('identity');
});

it('cancels a pending navigation when the lobby unmounts', async () => {
  const { navigate } = await openDetail();
  vi.useFakeTimers();
  fireEvent.click(document.querySelector('.lobby3d-detail__cta')!);
  cleanup();
  act(() => vi.advanceTimersByTime(1000));
  expect(navigate).not.toHaveBeenCalled();
});

it('wraps keyboard selection and restores focus on Escape', async () => {
  const { trigger } = await openDetail();
  fireEvent.keyDown(document, { key: 'ArrowLeft' });
  expect(screen.getByRole('dialog', { name: '返回经典大厅' })).toBeTruthy();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
});
