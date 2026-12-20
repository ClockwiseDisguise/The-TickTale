// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { RoomForm } from '../../src/features/lobby/LobbyPages';
import { networkSnapshot, profile } from '../fixtures/snapshots';
import { mockDialogMethods } from '../fixtures/dialog';
import * as roomsApi from '../../src/features/lobby/roomsApi';
import type { RoomEntry } from '../../src/shared/types';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

it('fires automatic entry once even when the still-visible parent rerenders while entry is pending', async () => {
  vi.useFakeTimers();
  mockDialogMethods();
  const created: RoomEntry = { id: '123456', title: '新房间', viewer: 'storyteller', mode: 'created', profile: profile };
  vi.spyOn(roomsApi, 'createRemoteRoom').mockResolvedValue(created);
  function Harness() {
    const [entries, setEntries] = useState(0);
    return <><output>进入次数：{entries}</output><RoomForm creating profile={profile} onEnterRoom={() => setEntries(value => value + 1)} onNavigate={() => {}} onResume={() => {}} notify={() => {}} /></>;
  }
  render(<Harness />);
  fireEvent.change(screen.getByPlaceholderText('例如：周五晚暗流局'), { target: { value: '新房间' } });
  fireEvent.click(screen.getByRole('switch', { name: '设置房间密钥' }));
  fireEvent.change(document.getElementById('room-key')!, { target: { value: 'ROOM123' } });
  fireEvent.click(screen.getByRole('button', { name: '创建房间' }));
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  expect(screen.getByRole('button', { name: '进入房间' })).toBeTruthy();
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(screen.getByText('进入次数：1')).toBeTruthy();
  await act(async () => { await vi.advanceTimersByTimeAsync(100); });
  expect(screen.getByText('进入次数：1')).toBeTruthy();
});

it('discards a disabled key and stops automatic entry while the host shares a new guest room', async () => {
  vi.useFakeTimers();
  mockDialogMethods();
  const guest = { ...profile, guest: true as const };
  const room = { ...networkSnapshot().room, hasKey: false, linksEnabled: true, allowGuests: true };
  const enter = vi.fn();
  const request = vi.fn(async (path: string, init: RequestInit) => {
    if (path === '/api/auth/me') return Response.json({ ...guest, avatar: null });
    if (path === '/api/rooms' && init.method === 'POST') return Response.json(room);
    if (path === '/api/rooms/' + room.id) return Response.json(room);
    if (path.endsWith('/share')) return Response.json({ token: 'A'.repeat(43) });
    throw new Error(path);
  });
  vi.stubGlobal('fetch', request);
  render(<RoomForm creating profile={guest} onNavigate={() => {}} onResume={() => {}} onEnterRoom={enter} notify={() => {}} />);
  const toggle = screen.getByRole('switch', { name: '设置房间密钥' });
  const submit = screen.getByRole('button', { name: '创建房间' });
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  fireEvent.change(screen.getByLabelText(/^房间名称/), { target: { value: '周五' } });
  expect(submit).toHaveProperty('disabled', false);
  fireEvent.click(screen.getByText('设置房间密钥'));
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  expect(submit).toHaveProperty('disabled', true);
  fireEvent.change(screen.getByPlaceholderText('设置房间密钥'), { target: { value: 'obsolete' } });
  expect(submit).toHaveProperty('disabled', false);
  fireEvent.click(toggle);
  fireEvent.click(submit);
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  expect(JSON.parse(String(request.mock.calls.find(([path]) => path === '/api/rooms')?.[1].body))).toEqual({ title: '周五' });
  expect(screen.getByRole('button', { name: '复制房间 ID' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '邀请' }));
  await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
  expect(screen.getByRole('img', { name: '邀请二维码' })).toBeTruthy();
  expect(enter).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));
  fireEvent.click(screen.getByRole('button', { name: '进入房间' }));
  expect(enter).toHaveBeenCalledOnce();
});
