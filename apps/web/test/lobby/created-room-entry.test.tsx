// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { RoomForm } from '../../src/features/lobby/LobbyPages';
import { profile } from '../fixtures/snapshots';
import * as roomsApi from '../../src/features/lobby/roomsApi';
import type { RoomEntry } from '../../src/shared/types';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

it('fires automatic entry once even when the still-visible parent rerenders while entry is pending', async () => {
  vi.useFakeTimers();
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
  const created: RoomEntry = { id: '123456', title: '新房间', viewer: 'storyteller', mode: 'created', profile: profile };
  vi.spyOn(roomsApi, 'createRemoteRoom').mockResolvedValue(created);
  function Harness() {
    const [entries, setEntries] = useState(0);
    return <><output>进入次数：{entries}</output><RoomForm creating profile={profile} onEnterRoom={() => setEntries(value => value + 1)} onNavigate={() => {}} onResume={() => {}} notify={() => {}} /></>;
  }
  render(<Harness />);
  fireEvent.change(screen.getByPlaceholderText('例如：周五晚暗流局'), { target: { value: '新房间' } });
  fireEvent.change(document.getElementById('room-key')!, { target: { value: 'ROOM123' } });
  fireEvent.click(screen.getByRole('button', { name: '创建房间' }));
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  expect(screen.getByRole('button', { name: '进入房间' })).toBeTruthy();
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(screen.getByText('进入次数：1')).toBeTruthy();
  await act(async () => { await vi.advanceTimersByTimeAsync(100); });
  expect(screen.getByText('进入次数：1')).toBeTruthy();
});
