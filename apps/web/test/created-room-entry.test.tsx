// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { RoomForm } from '../src/features/lobby/LobbyPages';
import { createDemoTransport, DEMO_PROFILE } from '../src/features/account/demoTransport';
import type { RoomEntry } from '../src/shared/types';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });
it('fires automatic entry once even when the still-visible parent rerenders while entry is pending', async () => {
  vi.useFakeTimers();
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
  const service = createDemoTransport({ storage: sessionStorage });
  const created: RoomEntry = { id: '123456', title: '新房间', viewer: 'storyteller', demo: true, mode: 'created', profile: DEMO_PROFILE };
  vi.spyOn(service, 'createRoom').mockResolvedValue(created);
  function Harness() {
    const [entries, setEntries] = useState(0);
    return <><output>进入次数：{entries}</output><RoomForm creating profile={DEMO_PROFILE} service={service} onEnterRoom={() => setEntries(value => value + 1)} onNavigate={() => {}} onResume={() => {}} notify={() => {}} /></>;
  }
  render(<Harness />);
  fireEvent.change(screen.getByPlaceholderText('例如：鸦影镇 · 今夜无眠'), { target: { value: '新房间' } });
  fireEvent.change(document.getElementById('room-key')!, { target: { value: 'ROOM123' } });
  fireEvent.click(screen.getByRole('button', { name: '创建房间' }));
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(screen.getByText('进入次数：1')).toBeTruthy();
  await act(async () => { await vi.advanceTimersByTimeAsync(100); });
  expect(screen.getByText('进入次数：1')).toBeTruthy();
});
