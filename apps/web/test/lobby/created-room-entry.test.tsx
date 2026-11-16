// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { RoomForm } from '../../src/features/lobby/LobbyPages';
import { profile } from '../fixtures/snapshots';
import * as roomsApi from '../../src/features/lobby/roomsApi';
import type { RoomEntry } from '../../src/shared/types';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

it.each([true, false])('shows storyteller selection only as part of the create flow (creating=%s)', creating => {
  render(<RoomForm creating={creating} profile={profile} onEnterRoom={() => {}} onNavigate={() => {}} onResume={() => {}} notify={() => {}} />);
  const steps = screen.getByRole('list', { name: creating ? '建房进度' : '加入进度' });
  expect(within(steps).getAllByRole('listitem')).toHaveLength(creating ? 4 : 3);
  expect(within(steps).getByText(creating ? '创建房间' : '加入房间').closest('li')?.getAttribute('aria-current')).toBe('step');
  expect(!!within(steps).queryByText('选择说书人')).toBe(creating);
  expect(within(steps).getByText('准备开始')).toBeTruthy();
});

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
  fireEvent.change(screen.getByPlaceholderText('例如：鸦影镇 · 今夜无眠'), { target: { value: '新房间' } });
  fireEvent.change(document.getElementById('room-key')!, { target: { value: 'ROOM123' } });
  fireEvent.click(screen.getByRole('button', { name: '创建房间' }));
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  expect(screen.getByRole('button', { name: '下一步：选择说书人' })).toBeTruthy();
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(screen.getByText('进入次数：1')).toBeTruthy();
  await act(async () => { await vi.advanceTimersByTimeAsync(100); });
  expect(screen.getByText('进入次数：1')).toBeTruthy();
});
