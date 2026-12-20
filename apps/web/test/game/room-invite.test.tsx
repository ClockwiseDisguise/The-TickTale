// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QRCodeSVG } from 'qrcode.react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RoomInviteDialog } from '../../src/features/game/room/RoomInviteDialog';
import { mockDialogMethods } from '../fixtures/dialog';
import { networkSnapshot } from '../fixtures/snapshots';

beforeEach(mockDialogMethods);
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function showInvite(hasKey = true) {
  const room = { ...networkSnapshot().room, hasKey, allowGuests: true, linksEnabled: true };
  let version = 1;
  const writeText = vi.fn(async (_value: string) => {});
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const request = vi.fn(async (path: string, options: RequestInit) => {
    const body = options.body && JSON.parse(String(options.body));
    if (path.endsWith('/share')) {
      const token = body.kind === 'normal' ? 'n'.repeat(43) : 'b'.repeat(42) + version;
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

const link = (token: string) => location.origin + location.pathname + '#invite/' + token;
const normal = link('n'.repeat(43));
const bypass = (version: number) => link('b'.repeat(42) + version);
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

async function checkCode(url: string) {
  await screen.findByDisplayValue(url);
  const code = screen.getByRole('img', { name: '邀请二维码' });
  const expected = render(<QRCodeSVG value={url} marginSize={4} />);
  expect(code.querySelector('path:last-child')?.getAttribute('d')).toEqual(
    expected.container.querySelector('path:last-child')!.getAttribute('d'),
  );
  expected.unmount();
}

it('copies the displayed QR destination, switches without changing access, and discards a revoked invitation', async () => {
  const { writeText, request } = showInvite();
  await checkCode(normal);
  click('复制链接');
  expect(writeText).toHaveBeenLastCalledWith(normal);
  click('免密邀请链接');
  expect(screen.queryByDisplayValue(normal)).toBeNull();
  await checkCode(bypass(1));
  click('复制链接');
  expect(writeText).toHaveBeenLastCalledWith(bypass(1));
  expect(request.mock.calls.some(([url]) => url.endsWith('/access'))).toBe(false);
  click('重置免密链接');
  click('确认重置');
  expect(screen.queryByDisplayValue(bypass(1))).toBeNull();
  await checkCode(bypass(2));
  click('普通链接');
  await checkCode(normal);
});

it('only offers normal links without a key, supports manual copy and independently toggles guests and links', async () => {
  const { writeText } = showInvite(false);
  await checkCode(normal);
  expect(screen.queryByText('免密邀请链接')).toBeNull();
  writeText.mockRejectedValueOnce(new Error());
  click('复制链接');
  await screen.findByText(/请手动复制/);
  const field = screen.getByDisplayValue<HTMLInputElement>(normal);
  expect(field.selectionEnd! - field.selectionStart!).toBe(normal.length);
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
