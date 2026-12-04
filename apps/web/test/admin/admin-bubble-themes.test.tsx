// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { render } from './renderWithToast';
import type { AdminBubbleThemeDto } from '@ticktale/protocol';
import { AdminPage } from '../../src/features/admin/AdminPage';
import { profile } from '../fixtures/snapshots';

const theme: AdminBubbleThemeDto = {
  id: 'bubble_one', name: '花边长气泡', url: '/api/bubble-themes/bubble_one/0123456789abcdef.png',
  width: 325, height: 150, slice: { top: 50, right: 62, bottom: 40, left: 112 },
  scaleBp: 620, textColor: '#294643', disabled: false, createdAt: 1000, updatedAt: 1000, disabledAt: null,
};

/** 只填 PNG 签名与 IHDR，足够让前端预览读取尺寸；真实校验仍由服务端完成。 */
function pngFile(width = 325, height = 150, name = 'bubble.png') {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return new File([bytes], name, { type: 'image/png' });
}

beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.open = false; } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function open(fetcher: ReturnType<typeof vi.fn>) {
  vi.stubGlobal('fetch', fetcher);
  render(<AdminPage profile={{ ...profile, role: 'admin' }} onHome={() => {}} />);
  fireEvent.click(screen.getByRole('tab', { name: '气泡主题' }));
  await waitFor(() => expect(fetcher).toHaveBeenCalledWith('/api/admin/bubble-themes', expect.anything()));
}

function fetcher(handleThemes: (path: string, init?: RequestInit) => Promise<Response>) {
  return vi.fn(async (path: string, init?: RequestInit) => {
    if (path.startsWith('/api/admin/accounts')) return Response.json({ accounts: [], total: 0 });
    if (path.startsWith('/api/admin/bubble-themes')) return handleThemes(path, init);
    throw new Error(`Unexpected request: ${path}`);
  });
}

function fillLayout(left = '112') {
  fireEvent.change(screen.getByLabelText(/^切片·上/), { target: { value: '50' } });
  fireEvent.change(screen.getByLabelText(/^切片·右/), { target: { value: '62' } });
  fireEvent.change(screen.getByLabelText(/^切片·下/), { target: { value: '40' } });
  fireEvent.change(screen.getByLabelText(/^切片·左/), { target: { value: left } });
  fireEvent.change(screen.getByLabelText(/^缩放/), { target: { value: '0.62' } });
  fireEvent.change(screen.getByLabelText(/^文字色/), { target: { value: '#294643' } });
}

it('lists bubble themes with geometry and does not load other admin lists', async () => {
  const request = fetcher(async () => Response.json({ themes: [
    theme,
    { ...theme, id: 'bubble_disabled', name: '停用气泡', disabled: true, disabledAt: 2000 },
  ] }));
  await open(request);
  expect(await screen.findByText('花边长气泡')).toBeTruthy();
  expect(screen.getByText('停用气泡')).toBeTruthy();
  expect(screen.getByText('可选用')).toBeTruthy();
  expect(screen.getByText('已停用')).toBeTruthy();
  expect(screen.getAllByText(/源图 325 × 150px · 缩放 0\.62 · 文字色 #294643/)).toHaveLength(2);
  expect(screen.getAllByText(/切片 上 50 \/ 右 62 \/ 下 40 \/ 左 112/)).toHaveLength(2);
  expect(request.mock.calls.some(([path]) => String(path).startsWith('/api/admin/rooms'))).toBe(false);
});

it('creates a theme from uploaded material and shows the real dimensions returned by the server', async () => {
  let rows: AdminBubbleThemeDto[] = [];
  const request = fetcher(async (_path, init) => {
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { name: string };
      const created = { ...theme, id: 'bubble_new', name: body.name };
      rows = [created];
      return Response.json({ theme: created }, { status: 201 });
    }
    return Response.json({ themes: rows });
  });
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '新增气泡主题' }));
  expect(await screen.findByText('还没有气泡主题')).toBeTruthy();
  expect((screen.getByLabelText(/^缩放/) as HTMLInputElement).value).toBe('1');
  fireEvent.change(screen.getByLabelText(/^主题名称/), { target: { value: '  新气泡  ' } });
  fireEvent.change(screen.getByLabelText('素材图片'), { target: { files: [pngFile()] } });
  expect(await screen.findByText(/源图尺寸 325 × 150px/)).toBeTruthy();
  fillLayout();
  expect(await screen.findByText('极短消息')).toBeTruthy();
  expect(screen.getByText(/左装饰 34\.7px · 右装饰 19\.2px · 可拉伸区 93\.6px/)).toBeTruthy();
  expect(screen.getByText(/最小气泡 60 × 54px/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '创建气泡主题' }));
  await screen.findByText('新气泡');
  const post = request.mock.calls.find(([, init]) => init?.method === 'POST');
  const body = JSON.parse(String(post?.[1]?.body)) as {
    name: string; image: string; slice: object; scaleBp: number; textColor: string;
  };
  expect(request).toHaveBeenCalledWith('/api/admin/bubble-themes', expect.objectContaining({ method: 'POST' }));
  expect(body.name).toBe('新气泡');
  expect(body.image).toMatch(/^data:image\/png;base64,/);
  expect(body.slice).toEqual({ top: 50, right: 62, bottom: 40, left: 112 });
  expect(body.scaleBp).toBe(620);
  expect(body.textColor).toBe('#294643');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByText(/尺寸 325 × 150px/).closest('.toast--success')).not.toBeNull();
});

it('edits the layout and replaces the image with layout fields in the same request', async () => {
  let rows = [theme];
  const request = fetcher(async (path, init) => {
    if (init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body)) as { name: string; slice: typeof theme.slice };
      rows = [{ ...theme, name: body.name, slice: body.slice, updatedAt: 2000 }];
      return Response.json({ theme: rows[0] });
    }
    if (init?.method === 'PUT' && String(path).endsWith('/image')) {
      rows = [{ ...theme, width: 400, height: 180, url: '/api/bubble-themes/bubble_one/fedcba9876543210.png', updatedAt: 2000 }];
      return Response.json({ theme: rows[0] });
    }
    return Response.json({ themes: rows });
  });
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '编辑布局' }));
  expect((screen.getByLabelText(/^主题名称/) as HTMLInputElement).value).toBe('花边长气泡');
  fireEvent.change(screen.getByLabelText(/^切片·左/), { target: { value: '100' } });
  fireEvent.click(screen.getByRole('button', { name: '保存布局' }));
  await waitFor(() => expect(request).toHaveBeenCalledWith('/api/admin/bubble-themes/bubble_one', expect.objectContaining({
    method: 'PATCH',
    body: JSON.stringify({ name: '花边长气泡', slice: { top: 50, right: 62, bottom: 40, left: 100 }, scaleBp: 620, textColor: '#294643' }),
  })));
  expect(screen.getByText(/布局已更新/).closest('.toast--success')).not.toBeNull();

  fireEvent.click(screen.getByRole('button', { name: '更换图片' }));
  fireEvent.change(screen.getByLabelText('素材图片'), { target: { files: [pngFile(400, 180, 'new.png')] } });
  expect(await screen.findByText(/源图尺寸 400 × 180px/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '更新图片' }));
  await waitFor(() => expect(request).toHaveBeenCalledWith('/api/admin/bubble-themes/bubble_one/image', expect.objectContaining({
    method: 'PUT', body: expect.stringContaining('"image":"data:image/png;base64,'),
  })));
  expect(screen.getByText(/新尺寸 400 × 180px/).closest('.toast--success')).not.toBeNull();
});

it('disables, enables and deletes themes with confirmation', async () => {
  let rows: AdminBubbleThemeDto[] = [theme];
  const request = fetcher(async (_path, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) as { disabled?: boolean } : {};
    if (init?.method === 'PATCH') {
      rows = [{ ...theme, disabled: body.disabled === true, disabledAt: body.disabled === true ? 2000 : null }];
      return Response.json({ theme: rows[0] });
    }
    if (init?.method === 'DELETE') {
      rows = [];
      return Response.json({ ok: true });
    }
    return Response.json({ themes: rows });
  });
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '停用' }));
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText(/已经选用它的账号暂时保留显示/)).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: '确认停用' }));
  expect(await screen.findByText('已停用')).toBeTruthy();
  expect(request).toHaveBeenCalledWith('/api/admin/bubble-themes/bubble_one', expect.objectContaining({
    method: 'PATCH', body: JSON.stringify({ disabled: true }),
  }));

  fireEvent.click(screen.getByRole('button', { name: '启用' }));
  expect(await screen.findByText('可选用')).toBeTruthy();
  expect(request).toHaveBeenCalledWith('/api/admin/bubble-themes/bubble_one', expect.objectContaining({
    method: 'PATCH', body: JSON.stringify({ disabled: false }),
  }));

  fireEvent.click(screen.getByRole('button', { name: '删除' }));
  const deletion = screen.getByRole('dialog');
  expect(within(deletion).getByText(/图片也不能恢复/)).toBeTruthy();
  fireEvent.click(within(deletion).getByRole('button', { name: '确认删除' }));
  expect(await screen.findByText('还没有气泡主题')).toBeTruthy();
  expect(request).toHaveBeenCalledWith('/api/admin/bubble-themes/bubble_one', expect.objectContaining({ method: 'DELETE' }));
  expect(screen.getByText(/已删除/).closest('.toast--success')).not.toBeNull();
});

it('rejects missing names, unsupported files and slices wider than the material', async () => {
  const request = fetcher(async () => Response.json({ themes: [] }));
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '新增气泡主题' }));
  fireEvent.click(screen.getByRole('button', { name: '创建气泡主题' }));
  expect(await screen.findByText('请输入主题名称')).toBeTruthy();
  expect(screen.getByText('请选择素材图片')).toBeTruthy();

  fireEvent.change(screen.getByLabelText(/^主题名称/), { target: { value: '测试气泡' } });
  fireEvent.change(screen.getByLabelText('素材图片'), {
    target: { files: [new File(['text'], 'bubble.gif', { type: 'image/gif' })] },
  });
  expect(await screen.findByText('请选择 PNG 或 WebP 格式的图片')).toBeTruthy();
  expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);

  fireEvent.change(screen.getByLabelText('素材图片'), { target: { files: [pngFile(100, 60)] } });
  await screen.findByText(/源图尺寸 100 × 60px/);
  fillLayout('90');
  expect(screen.getByText('左 + 右切片必须小于源图宽度（100px）')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '创建气泡主题' }));
  expect(await screen.findByText('左 + 右切片必须小于源图宽度（100px）')).toBeTruthy();
  expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
});