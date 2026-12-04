// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { render } from './renderWithToast';
import type { AdminCardBackDto } from '@ticktale/protocol';
import { AdminPage } from '../../src/features/admin/AdminPage';
import { profile } from '../fixtures/snapshots';

const cardBack: AdminCardBackDto = {
  id: 'card_one', name: '旧钟楼', url: '/api/card-backs/card_one/0123456789abcdef.webp',
  width: 404, height: 698, disabled: false, createdAt: 1000, updatedAt: 1000, disabledAt: null,
};

/** 只填 PNG 签名与 IHDR，足够让前端预览读取尺寸；真实校验仍由服务端完成。 */
function pngFile(width = 404, height = 698, name = 'back.png') {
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
  fireEvent.click(screen.getByRole('tab', { name: '卡背' }));
  await waitFor(() => expect(fetcher).toHaveBeenCalledWith('/api/admin/card-backs', expect.anything()));
}

function fetcher(handleCardBacks: (path: string, init?: RequestInit) => Promise<Response>) {
  return vi.fn(async (path: string, init?: RequestInit) => {
    if (path.startsWith('/api/admin/accounts')) return Response.json({ accounts: [], total: 0 });
    if (path.startsWith('/api/admin/card-backs')) return handleCardBacks(path, init);
    throw new Error(`Unexpected request: ${path}`);
  });
}

it('lists card backs with their status, size and thumbnail ratio', async () => {
  const request = fetcher(async () => Response.json({ cardBacks: [
    cardBack,
    { ...cardBack, id: 'card_disabled', name: '停用卡背', disabled: true, disabledAt: 2000 },
  ] }));
  await open(request);
  expect(await screen.findByText('旧钟楼')).toBeTruthy();
  expect(screen.getByText('停用卡背')).toBeTruthy();
  expect(screen.getByText('可选用')).toBeTruthy();
  expect(screen.getByText('已停用')).toBeTruthy();
  expect(screen.getAllByText(/源图 404 × 698px · 高宽比 1\.73 : 1/)).toHaveLength(2);
  const thumb = document.querySelector('.card-back-thumb');
  expect(thumb?.getAttribute('style')).toContain('aspect-ratio: 404 / 698');
  expect(request.mock.calls.some(([path]) => String(path).startsWith('/api/admin/rooms'))).toBe(false);
});

it('creates a card back from a name and uploaded PNG then refreshes the list', async () => {
  let rows: AdminCardBackDto[] = [];
  const request = fetcher(async (_path, init) => {
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { name: string; image: string };
      const created = { ...cardBack, name: body.name, url: '/api/card-backs/card_new/0123456789abcdef.png' };
      rows = [created];
      return Response.json({ cardBack: created }, { status: 201 });
    }
    return Response.json({ cardBacks: rows });
  });
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '新增卡背' }));
  expect(await screen.findByText('还没有卡背')).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/^卡背名称/), { target: { value: '  新卡背  ' } });
  fireEvent.change(screen.getByLabelText('素材图片'), { target: { files: [pngFile()] } });
  await waitFor(() => expect(screen.getByAltText('卡背预览')).toBeTruthy());
  expect(screen.getByText(/源图尺寸 404 × 698px/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '创建卡背' }));
  await screen.findByText('新卡背');
  const post = request.mock.calls.find(([, init]) => init?.method === 'POST');
  const body = JSON.parse(String(post?.[1]?.body)) as { name: string; image: string };
  expect(request).toHaveBeenCalledWith('/api/admin/card-backs', expect.objectContaining({ method: 'POST' }));
  expect(body.name).toBe('新卡背');
  expect(body.image).toMatch(/^data:image\/png;base64,/);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByText(/已创建/).closest('.toast--success')).not.toBeNull();
});

it('rejects formats other than PNG / WebP and oversized files before sending', async () => {
  const request = fetcher(async () => Response.json({ cardBacks: [] }));
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '新增卡背' }));
  const input = screen.getByLabelText('素材图片');
  fireEvent.change(input, { target: { files: [new File(['jpeg'], 'back.jpg', { type: 'image/jpeg' })] } });
  expect(await screen.findByText('请选择 PNG 或 WebP 格式的图片')).toBeTruthy();
  fireEvent.change(input, { target: { files: [new File(['gif'], 'back.gif', { type: 'image/gif' })] } });
  expect(await screen.findByText('请选择 PNG 或 WebP 格式的图片')).toBeTruthy();
  fireEvent.change(input, { target: { files: [new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' })] } });
  expect(await screen.findByText('图片不能超过 2MB')).toBeTruthy();
  expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
});

it('renames a card back and replaces only its image', async () => {
  let rows = [cardBack];
  const request = fetcher(async (path, init) => {
    if (init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body)) as { name?: string };
      rows = [{ ...cardBack, name: body.name ?? cardBack.name, updatedAt: 2000 }];
      return Response.json({ cardBack: rows[0] });
    }
    if (init?.method === 'PUT' && String(path).endsWith('/image')) {
      rows = [{ ...cardBack, name: '银背', url: '/api/card-backs/card_one/fedcba9876543210.png', updatedAt: 2000 }];
      return Response.json({ cardBack: rows[0] });
    }
    return Response.json({ cardBacks: rows });
  });
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '重命名' }));
  expect((screen.getByLabelText(/^卡背名称/) as HTMLInputElement).value).toBe('旧钟楼');
  fireEvent.change(screen.getByLabelText(/^卡背名称/), { target: { value: '银背' } });
  fireEvent.click(screen.getByRole('button', { name: '保存名称' }));
  await screen.findByText('银背');
  expect(request).toHaveBeenCalledWith('/api/admin/card-backs/card_one', expect.objectContaining({
    method: 'PATCH', body: JSON.stringify({ name: '银背' }),
  }));

  fireEvent.click(screen.getByRole('button', { name: '更换图片' }));
  expect((screen.getByAltText('卡背预览') as HTMLImageElement).getAttribute('src')).toBe(cardBack.url);
  expect(screen.getByText('源图尺寸 404 × 698px（当前素材）')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('素材图片'), { target: { files: [pngFile()] } });
  await waitFor(() => expect((screen.getByAltText('卡背预览') as HTMLImageElement).getAttribute('src')).toMatch(/^data:image\/png;base64,/));
  expect(screen.getByText(/源图尺寸 404 × 698px（上传预览/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '更新图片' }));
  await waitFor(() => expect(request).toHaveBeenCalledWith('/api/admin/card-backs/card_one/image', expect.objectContaining({ method: 'PUT' })));
  const put = request.mock.calls.find(([path, init]) => String(path).endsWith('/image') && init?.method === 'PUT');
  expect(JSON.parse(String(put?.[1]?.body))).toEqual({ image: expect.stringMatching(/^data:image\/png;base64,/) });
  expect(screen.getByText(/图片已更新/).closest('.toast--success')).not.toBeNull();
});

it('disables, enables and deletes card backs with confirmation', async () => {
  let rows: AdminCardBackDto[] = [cardBack];
  const request = fetcher(async (_path, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) as { disabled?: boolean } : {};
    if (init?.method === 'PATCH') {
      rows = [{ ...cardBack, disabled: body.disabled === true, disabledAt: body.disabled === true ? 2000 : null }];
      return Response.json({ cardBack: rows[0] });
    }
    if (init?.method === 'DELETE') {
      rows = [];
      return Response.json({ ok: true });
    }
    return Response.json({ cardBacks: rows });
  });
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '停用' }));
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText(/已经选用它的账号暂时保留显示/)).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: '确认停用' }));
  expect(await screen.findByText('已停用')).toBeTruthy();
  expect(request).toHaveBeenCalledWith('/api/admin/card-backs/card_one', expect.objectContaining({
    method: 'PATCH', body: JSON.stringify({ disabled: true }),
  }));

  fireEvent.click(screen.getByRole('button', { name: '启用' }));
  expect(await screen.findByText('可选用')).toBeTruthy();
  expect(request).toHaveBeenCalledWith('/api/admin/card-backs/card_one', expect.objectContaining({
    method: 'PATCH', body: JSON.stringify({ disabled: false }),
  }));

  fireEvent.click(screen.getByRole('button', { name: '删除' }));
  const deletion = screen.getByRole('dialog');
  expect(within(deletion).getByText(/回落到内置卡背/)).toBeTruthy();
  expect(within(deletion).getByText(/图片也不能恢复/)).toBeTruthy();
  fireEvent.click(within(deletion).getByRole('button', { name: '确认删除' }));
  expect(await screen.findByText('还没有卡背')).toBeTruthy();
  expect(request).toHaveBeenCalledWith('/api/admin/card-backs/card_one', expect.objectContaining({ method: 'DELETE' }));
  expect(screen.getByText(/已删除/).closest('.toast--success')).not.toBeNull();
});

it('rejects a PNG whose header cannot be measured', async () => {
  const request = fetcher(async () => Response.json({ cardBacks: [] }));
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '新增卡背' }));
  fireEvent.change(screen.getByLabelText(/^卡背名称/), { target: { value: '坏图' } });
  fireEvent.change(screen.getByLabelText('素材图片'), { target: { files: [new File(['text'], 'broken.png', { type: 'image/png' })] } });
  expect(await screen.findByText('无法读取卡背尺寸，请确认是静态 PNG 或 WebP')).toBeTruthy();
  expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
});

function deferredResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>(done => { resolve = done; });
  return { promise, resolve };
}

it('requires both a name and an image before creating', async () => {
  const request = fetcher(async () => Response.json({ cardBacks: [] }));
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '新增卡背' }));
  fireEvent.click(screen.getByRole('button', { name: '创建卡背' }));
  expect(await screen.findByText('请输入卡背名称')).toBeTruthy();
  expect(screen.getByText('请选择卡背图片')).toBeTruthy();
  expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
});

it('discards an accepted image when its replacement is rejected', async () => {
  const request = fetcher(async () => Response.json({ cardBacks: [] }));
  await open(request);
  fireEvent.click(await screen.findByRole('button', { name: '新增卡背' }));
  fireEvent.change(screen.getByLabelText(/^卡背名称/), { target: { value: '旧图作废' } });
  fireEvent.change(screen.getByLabelText('素材图片'), { target: { files: [pngFile()] } });
  await waitFor(() => expect(screen.getByAltText('卡背预览')).toBeTruthy());
  fireEvent.change(screen.getByLabelText('素材图片'), { target: { files: [new File(['gif'], 'back.gif', { type: 'image/gif' })] } });
  expect(await screen.findByText('请选择 PNG 或 WebP 格式的图片')).toBeTruthy();
  expect(screen.queryByAltText('卡背预览')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '创建卡背' }));
  expect(await screen.findByText('请选择卡背图片')).toBeTruthy();
  expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
});

it('keeps the list mounted and row actions locked while refreshing', async () => {
  const refresh = deferredResponse();
  let reads = 0;
  const request = fetcher(async () => {
    reads++;
    return reads === 1 ? Response.json({ cardBacks: [cardBack] }) : refresh.promise;
  });
  await open(request);
  const row = (await screen.findByText('旧钟楼')).closest('li');
  const list = screen.getByRole('list', { name: '卡背素材列表' });
  fireEvent.click(screen.getByRole('button', { name: '刷新列表' }));
  expect(screen.getByRole('list', { name: '卡背素材列表' })).toBe(list);
  expect(screen.getByText('旧钟楼').closest('li')).toBe(row);
  expect((screen.getByRole('button', { name: '重命名' }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: '删除' }) as HTMLButtonElement).disabled).toBe(true);
  await act(async () => { refresh.resolve(Response.json({ cardBacks: [{ ...cardBack, name: '更新后的卡背' }] })); });
  expect(screen.getByText('更新后的卡背').closest('li')).toBe(row);
  expect((screen.getByRole('button', { name: '删除' }) as HTMLButtonElement).disabled).toBe(false);
});

it('clears card backs when a refresh reports lost administrator access', async () => {
  let reads = 0;
  const request = fetcher(async () => {
    reads++;
    return reads === 1 ? Response.json({ cardBacks: [cardBack] })
      : Response.json({ error: { code: 'forbidden', message: 'denied' } }, { status: 403 });
  });
  await open(request);
  await screen.findByText('旧钟楼');
  fireEvent.click(screen.getByRole('button', { name: '刷新列表' }));
  expect(await screen.findByText('管理权限已失效，请重新登录管理员账号。')).toBeTruthy();
  expect(screen.queryByText('旧钟楼')).toBeNull();
  expect(screen.queryByRole('list', { name: '卡背素材列表' })).toBeNull();
});

it.each(['save', 'delete'] as const)('clears card back data when %s reports lost administrator access', async action => {
  const request = fetcher(async (_path, init) => init?.method && init.method !== 'GET'
    ? Response.json({ error: { code: 'forbidden', message: 'denied' } }, { status: 403 })
    : Response.json({ cardBacks: [cardBack] }));
  await open(request);
  await screen.findByText('旧钟楼');
  if (action === 'save') {
    fireEvent.click(screen.getByRole('button', { name: '重命名' }));
    fireEvent.click(screen.getByRole('button', { name: '保存名称' }));
  } else {
    fireEvent.click(screen.getByRole('button', { name: '删除' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认删除' }));
  }
  expect(await screen.findByText('管理权限已失效，请重新登录管理员账号。')).toBeTruthy();
  expect(screen.queryByText('旧钟楼')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
});
