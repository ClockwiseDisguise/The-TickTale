// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { RoomForm } from '../../src/features/lobby/LobbyPages';
import { LobbyPage3D } from '../../src/features/lobby3d/LobbyPage3D';
import { ToastViewport } from '../../src/shared/ui/ToastViewport';
import { clearToasts, notify } from '../../src/shared/ui/useToast';
import * as roomsApi from '../../src/features/lobby/roomsApi';
import { profile } from '../fixtures/snapshots';

vi.mock('../../src/features/lobby3d/iconTextures', () => ({ loadIconCanvases: async () => new Map() }));
vi.mock('../../src/features/lobby3d/scene', () => ({ createWheelScene: () => { throw new Error('WebGL unavailable'); } }));
afterEach(() => { cleanup(); clearToasts(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function openForm() {
  render(<><ToastViewport /><RoomForm creating={false} profile={profile} onNavigate={() => {}} onEnterRoom={() => {}} onResume={() => {}} notify={notify} /></>);
  fireEvent.change(screen.getByPlaceholderText('输入 6 位房间 ID'), { target: { value: '731204' } });
  fireEvent.change(screen.getByPlaceholderText('输入房间密钥'), { target: { value: 'secret42' } });
  fireEvent.click(screen.getByRole('button', { name: '加入房间' }));
}

it('moves transient room entry failures to the global viewport', async () => {
  vi.spyOn(roomsApi, 'joinRemoteRoom').mockRejectedValue(new Error('网络暂时不可用'));
  openForm();
  const message = await screen.findByText('网络暂时不可用');
  expect(message.closest('.toast')).toBeTruthy();
  expect(document.querySelector('.inline-error')).toBeNull();
});

it('keeps an HTTP room-key rejection inline, preserves the room code and focuses the cleared key', async () => {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => path === '/api/auth/me'
    ? Response.json({ ...profile, avatar: null })
    : Response.json({ error: { code: 'wrong-room-key', message: '房间密钥不正确' } }, { status: 403 })));
  openForm();
  const message = await screen.findByText('房间密钥不正确');
  expect(message.closest('.inline-error')).toBeTruthy();
  expect(message.closest('.toast')).toBeNull();
  expect(screen.getAllByText('房间密钥不正确')).toHaveLength(1);
  expect(screen.getByPlaceholderText('输入 6 位房间 ID')).toHaveProperty('value', '731204');
  const key = screen.getByPlaceholderText('输入房间密钥');
  expect(key).toHaveProperty('value', '');
  await vi.waitFor(() => expect(document.activeElement).toBe(key));
});

it('announces the 3D fallback once without leaving a persistent notice in the lobby', async () => {
  const props = { profile, activeRoom: null, onNavigate: () => {}, onResume: () => {}, onLogout: () => {} };
  const view = render(<><ToastViewport /><LobbyPage3D {...props} /></>);
  const message = await screen.findByText('当前设备不支持 3D 星环，已切换为列表视图。');
  expect(message.closest('.toast')).toBeTruthy();
  expect(document.querySelector('.lobby3d-note')).toBeNull();
  view.rerender(<><ToastViewport /><LobbyPage3D {...props} /></>);
  expect(screen.getAllByText('当前设备不支持 3D 星环，已切换为列表视图。')).toHaveLength(1);
});
