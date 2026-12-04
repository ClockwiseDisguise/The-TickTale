// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { render } from './renderWithToast';
import type { AdminAvatarFrameDto } from '@ticktale/protocol';
import { AdminPage } from '../../src/features/admin/AdminPage';
import { profile } from '../fixtures/snapshots';

const frame: AdminAvatarFrameDto = {
  id: 'frame_one', name: '金边', url: '/api/avatar-frames/frame_one/0123456789abcdef.png',
  disabled: false, createdAt: 1000, updatedAt: 1000, disabledAt: null,
};

function pngFile(name = 'frame.png') {
  return new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], name, { type: 'image/png' });
}

beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function open(fetcher: ReturnType<typeof vi.fn>) {
  vi.stubGlobal('fetch', fetcher);
  render(<AdminPage profile={{ ...profile, role: 'admin' }} onHome={() => {}} />);
  fireEvent.click(screen.getByRole('tab', { name: '头像框' }));
  await waitFor(() => expect(fetcher).toHaveBeenCalledWith('/api/admin/avatar-frames', expect.anything()));
}

function fetcher(handleFrames: (path: string, init?: RequestInit) => Promise<Response>) {
  return vi.fn(async (path: string, init?: RequestInit) => {
    if (path.startsWith('/api/admin/accounts')) return Response.json({ accounts: [], total: 0 });
    if (path.startsWith('/api/admin/avatar-frames')) return handleFrames(path, init);
    throw new Error(`Unexpected request: ${path}`);
  });
}

it('lists frames with their availability and does not load other admin lists', async () => {
  const request = fetcher(async () => Response.json({ frames: [
    frame,
    { ...frame, id: 'frame_disabled', name: '停用框', disabled: true, disabledAt: 2000 },
  ] }));
  await open(request);
  expect(await screen.findByText('金边')).toBeTruthy();
  expect(screen.getByText('停用框')).toBeTruthy();
  expect(screen.getByText('可选用')).toBeTruthy();
  expect(screen.getByText('已停用')).toBeTruthy();
  expect(request.mock.calls.some(([path]) => String(path).startsWith('/api/admin/rooms'))).toBe(false);
});

it('creates a frame from a name and uploaded image then refreshes the list', async () => {
  let rows: AdminAvatarFrameDto[] = [];
  const request = fetcher(async (_path, init) => {
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { name: string; image: string };
      const created = { ...frame, name: body.name, url: '/api/avatar-frames/frame_new/0123456789abcdef.png' };
      rows = [created];
      return Response.json({ frame: created }, { status: 201 });
    }
    return Response.json({ frames: rows });
  });
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '新增头像框' }));
  expect(await screen.findByText('还没有头像框')).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/^头像框名称/), { target: { value: '  新框  ' } });
  fireEvent.change(screen.getByLabelText('素材图片'), { target: { files: [pngFile()] } });
  await waitFor(() => expect(screen.getByAltText('头像框预览')).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: '创建头像框' }));
  await screen.findByText('新框');
  const post = request.mock.calls.find(([, init]) => init?.method === 'POST');
  const body = JSON.parse(String(post?.[1]?.body)) as { name: string; image: string };
  expect(request).toHaveBeenCalledWith('/api/admin/avatar-frames', expect.objectContaining({ method: 'POST' }));
  expect(body.name).toBe('新框');
  expect(body.image).toMatch(/^data:image\/png;base64,/);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByText(/已创建/).closest('.toast--success')).not.toBeNull();
});

it('renames a frame and replaces only its image', async () => {
  let rows = [frame];
  const request = fetcher(async (path, init) => {
    if (init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body)) as { name?: string };
      rows = [{ ...frame, name: body.name ?? frame.name, updatedAt: 2000 }];
      return Response.json({ frame: rows[0] });
    }
    if (init?.method === 'PUT' && String(path).endsWith('/image')) {
      rows = [{ ...frame, name: '银边', url: '/api/avatar-frames/frame_one/fedcba9876543210.png', updatedAt: 2000 }];
      return Response.json({ frame: rows[0] });
    }
    return Response.json({ frames: rows });
  });
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '重命名' }));
  expect((screen.getByLabelText(/^头像框名称/) as HTMLInputElement).value).toBe('金边');
  fireEvent.change(screen.getByLabelText(/^头像框名称/), { target: { value: '银边' } });
  fireEvent.click(screen.getByRole('button', { name: '保存名称' }));
  await screen.findByText('银边');
  expect(request).toHaveBeenCalledWith('/api/admin/avatar-frames/frame_one', expect.objectContaining({
    method: 'PATCH', body: JSON.stringify({ name: '银边' }),
  }));

  fireEvent.click(screen.getByRole('button', { name: '更换图片' }));
  fireEvent.change(screen.getByLabelText('素材图片'), { target: { files: [pngFile('new.png')] } });
  await waitFor(() => expect(screen.getByAltText('头像框预览')).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: '更新图片' }));
  await waitFor(() => expect(request).toHaveBeenCalledWith('/api/admin/avatar-frames/frame_one/image', expect.objectContaining({ method: 'PUT' })));
  expect(screen.getByText(/图片已更新/).closest('.toast--success')).not.toBeNull();
});

it('disables, enables and deletes frames with confirmation', async () => {
  let rows: AdminAvatarFrameDto[] = [frame];
  const request = fetcher(async (_path, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) as { disabled?: boolean } : {};
    if (init?.method === 'PATCH') {
      rows = [{ ...frame, disabled: body.disabled === true, disabledAt: body.disabled === true ? 2000 : null }];
      return Response.json({ frame: rows[0] });
    }
    if (init?.method === 'DELETE') {
      rows = [];
      return Response.json({ ok: true });
    }
    return Response.json({ frames: rows });
  });
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '停用' }));
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText(/已佩戴的账号暂时保留显示/)).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: '确认停用' }));
  expect(await screen.findByText('已停用')).toBeTruthy();
  expect(request).toHaveBeenCalledWith('/api/admin/avatar-frames/frame_one', expect.objectContaining({
    method: 'PATCH', body: JSON.stringify({ disabled: true }),
  }));

  fireEvent.click(screen.getByRole('button', { name: '启用' }));
  expect(await screen.findByText('可选用')).toBeTruthy();
  expect(request).toHaveBeenCalledWith('/api/admin/avatar-frames/frame_one', expect.objectContaining({
    method: 'PATCH', body: JSON.stringify({ disabled: false }),
  }));

  fireEvent.click(screen.getByRole('button', { name: '删除' }));
  const deletion = screen.getByRole('dialog');
  expect(within(deletion).getByText(/图片也不能恢复/)).toBeTruthy();
  fireEvent.click(within(deletion).getByRole('button', { name: '确认删除' }));
  expect(await screen.findByText('还没有头像框')).toBeTruthy();
  expect(request).toHaveBeenCalledWith('/api/admin/avatar-frames/frame_one', expect.objectContaining({ method: 'DELETE' }));
  expect(screen.getByText(/已删除/).closest('.toast--success')).not.toBeNull();
});

it('rejects missing names and unsupported files before sending a write', async () => {
  const request = fetcher(async () => Response.json({ frames: [] }));
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '新增头像框' }));
  fireEvent.click(screen.getByRole('button', { name: '创建头像框' }));
  expect(await screen.findByText('请输入头像框名称')).toBeTruthy();
  expect(screen.getByText('请选择素材图片')).toBeTruthy();

  fireEvent.change(screen.getByLabelText(/^头像框名称/), { target: { value: '测试框' } });
  fireEvent.change(screen.getByLabelText('素材图片'), {
    target: { files: [new File(['text'], 'frame.txt', { type: 'text/plain' })] },
  });
  expect(await screen.findByText('请选择 PNG、JPEG、GIF 或 WebP 格式的图片')).toBeTruthy();
  expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
});