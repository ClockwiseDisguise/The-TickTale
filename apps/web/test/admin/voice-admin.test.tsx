// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { VoiceDashboard } from '@ticktale/protocol/voice';
import { VoiceAdmin } from '../../src/features/admin/VoiceAdmin';
import { adminTabFromHash } from '../../src/features/admin/AdminNavigation';

beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function start() {
  const initial: VoiceDashboard = {
    revision: crypto.randomUUID(), storage: 'saved',
    settings: { enabled: true, scope: 'all', roomIds: [], allowSpectators: true, allowHostControl: true,
      maxRooms: 3, maxMembers: 12, warningMbps: 20 },
    relay: { rttMs: 55, cpuPercent: 8, usedBytes: 500, totalBytes: 2000, outboundMbps: 21 },
    rooms: [{ roomId: '123456', createdAt: 100, title: '钟楼镇', members: 5, adminPaused: false, hostPaused: false }],
  };
  const fetch = vi.fn(async (_url: string, _options: RequestInit) => Response.json(initial));
  vi.stubGlobal('fetch', fetch);
  render(<VoiceAdmin />);
  return { fetch, initial };
}

it('preserves unsaved edits on refresh and validates room codes before saving', async () => {
  expect(adminTabFromHash('#admin/voice')).toBe('voice');
  const { fetch, initial } = start();
  fireEvent.click(await screen.findByRole('radio', { name: '指定房间' }));
  const input = screen.getByLabelText('开放房号');
  fireEvent.change(input, { target: { value: '12345' } });
  expect((screen.getByRole('button', { name: '保存设置' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(input, { target: { value: '123456，234567' } });
  fireEvent.click(screen.getByRole('button', { name: '刷新' }));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  fireEvent.click(screen.getByRole('button', { name: '保存设置' }));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
  expect(JSON.parse(String(fetch.mock.calls[2]![1].body))).toEqual({
    revision: initial.revision, settings: { ...initial.settings, scope: 'selected', roomIds: ['123456', '234567'] },
  });
});

it('confirms emergency stop separately from the unsaved settings form', async () => {
  const { fetch } = start();
  expect((await screen.findByRole('alert')).textContent).toContain('出带宽');
  fireEvent.click(screen.getByRole('button', { name: '紧急停用' }));
  expect(fetch).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: '确认停用' }));
  await waitFor(() => expect(fetch.mock.calls[1]?.[0]).toBe('/api/admin/voice/stop'));
});
