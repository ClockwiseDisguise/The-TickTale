// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QRCodeSVG } from 'qrcode.react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RoomInviteDialog } from '../../src/features/game/room/RoomInviteDialog';
import { mockDialogMethods } from '../fixtures/dialog';
import { networkSnapshot } from '../fixtures/snapshots';

beforeEach(mockDialogMethods);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function showInvite(hasKey = true, linksEnabled = true) {
  const room = { ...networkSnapshot().room, hasKey, allowGuests: true, linksEnabled };
  let version = 1;
  const writeText = vi.fn(async (_value: string) => {});
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const request = vi.fn(async (path: string, options: RequestInit) => {
    const body = options.body && JSON.parse(String(options.body));
    if (path.endsWith('/share')) {
      const token = body.kind === 'normal' ? 'n'.repeat(12) : 'b'.repeat(22) + version;
      return Response.json({ token });
    }
    if (path.endsWith('/access')) {
      if (body.resetBypass) version++;
      if ('linksEnabled' in body) room.linksEnabled = body.linksEnabled;
      if ('allowGuests' in body) room.allowGuests = body.allowGuests;
    }
    return Response.json(room);
  });
  vi.stubGlobal('fetch', request);
  render(<RoomInviteDialog roomId={room.id} onClose={() => {}} />);
  return { writeText, request };
}

const link = (token: string) => location.origin + location.pathname + '#i/' + token;
const normal = link('n'.repeat(12));
const bypass = (version: number) => link('b'.repeat(22) + version);
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

async function checkCode(url: string) {
  const code = await screen.findByRole('img', { name: '邀请二维码' });
  const expected = render(<QRCodeSVG value={url} marginSize={4} />);
  expect(code.querySelector('path:last-child')?.getAttribute('d')).toEqual(
    expected.container.querySelector('path:last-child')!.getAttribute('d'),
  );
  expected.unmount();
}

it('copies the displayed QR destination, switches without changing access, and discards a revoked invitation', async () => {
  const { writeText, request } = showInvite();
  await checkCode(normal);
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.getByRole('button', { name: '凭密钥加入' }).getAttribute('aria-pressed')).toBe('true');
  click('复制链接');
  expect(writeText).toHaveBeenLastCalledWith(normal);
  await screen.findByText('已复制');
  click('免密加入');
  expect(screen.queryByRole('img', { name: '邀请二维码' })).toBeNull();
  await checkCode(bypass(1));
  expect(screen.getByText(/转发后仍可免密加入/)).toBeTruthy();
  click('复制链接');
  expect(writeText).toHaveBeenLastCalledWith(bypass(1));
  expect(request.mock.calls.some(([url]) => url.endsWith('/access'))).toBe(false);
  click('邀请设置');
  click('重置免密链接');
  click('确认重置');
  expect(screen.queryByRole('img', { name: '邀请二维码' })).toBeNull();
  await checkCode(bypass(2));
  click('凭密钥加入');
  await checkCode(normal);
});

it('only offers normal links without a key, supports manual copy and independently toggles guests and links', async () => {
  const { writeText } = showInvite(false);
  await checkCode(normal);
  expect(screen.queryByRole('group', { name: '加入方式' })).toBeNull();
  writeText.mockRejectedValueOnce(new Error());
  click('复制链接');
  await screen.findByText(/请手动复制/);
  const field = screen.getByDisplayValue<HTMLInputElement>(normal);
  expect(field.selectionEnd! - field.selectionStart!).toBe(normal.length);
  click('邀请设置');
  const guests = screen.getByRole('checkbox', { name: '允许新游客加入' });
  fireEvent.click(guests);
  await waitFor(() => expect(guests).toHaveProperty('checked', false));
  await checkCode(normal);
  const links = screen.getByRole('checkbox', { name: '开启链接邀请' });
  fireEvent.click(links);
  click('确认关闭');
  await waitFor(() => expect(links).toHaveProperty('checked', false));
  expect(screen.queryByRole('img', { name: '邀请二维码' })).toBeNull();
  expect(screen.queryByDisplayValue(normal)).toBeNull();
  expect(guests).toHaveProperty('checked', false);
});

it('shows how to re-enable links immediately when sharing is off', async () => {
  const { request } = showInvite(false, false);
  const links = await screen.findByRole('checkbox', { name: '开启链接邀请' });
  expect(request.mock.calls.some(([url]) => url.endsWith('/share'))).toBe(false);
  fireEvent.click(links);
  await checkCode(normal);
});
