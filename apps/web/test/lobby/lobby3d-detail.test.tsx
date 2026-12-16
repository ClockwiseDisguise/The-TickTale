// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { LobbyPage3D } from '../../src/features/lobby3d/LobbyPage3D';
import { profile } from '../fixtures/snapshots';

const scene = vi.hoisted(() => ({
  activate: vi.fn(() => ({ x: 20, y: -15 })),
  reset: vi.fn(),
  destroy: vi.fn(),
}));
vi.mock('../../src/features/lobby3d/iconTextures', () => ({ loadIconCanvases: async () => new Map() }));
vi.mock('../../src/features/lobby3d/scene', () => ({ createWheelScene: () => scene }));
vi.mock('../../src/features/lobby3d/inscription', () => ({ createInscription: () => undefined }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

async function openDetail() {
  const navigate = vi.fn();
  render(<LobbyPage3D profile={{ ...profile, role: 'user' }} activeRoom={null}
    onNavigate={navigate} onResume={vi.fn()} onLogout={vi.fn()} />);
  await vi.waitFor(() => expect(screen.queryByText('正在点亮星环…')).toBeNull());
  const menu = screen.getByRole('navigation', { name: '星空大厅入口' });
  const trigger = within(menu).getByRole('button', { name: '开始游戏' });
  trigger.focus();
  fireEvent.click(trigger);
  return { navigate, trigger };
}

it('switches available entries without restarting the scene and runs the active action', async () => {
  const { navigate } = await openDetail();
  const rail = within(screen.getByRole('navigation', { name: '切换大厅入口' }));
  expect(rail.queryByText(/返回房间|后台管理|说书助手/)).toBeNull();
  fireEvent.click(rail.getByText('好友'));
  expect(screen.getByRole('dialog', { name: '好友' })).toBeTruthy();
  const dock = within(screen.getByRole('navigation', { name: '相邻入口' }));
  fireEvent.click(dock.getByRole('button', { name: '钟楼百科' }));
  expect(scene.activate).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: '进入百科' }));
  expect(navigate).toHaveBeenCalledWith('wiki');
  expect(scene.reset).toHaveBeenCalledOnce();
});

it('wraps keyboard selection and restores focus on Escape', async () => {
  const { trigger } = await openDetail();
  fireEvent.keyDown(document, { key: 'ArrowLeft' });
  expect(screen.getByRole('dialog', { name: '返回经典大厅' })).toBeTruthy();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
});
