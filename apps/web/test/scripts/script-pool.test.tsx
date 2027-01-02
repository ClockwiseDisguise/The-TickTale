// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { CustomScriptDto, ScriptPoolItem } from '@ticktale/protocol';
import { ScriptWorkshopPage } from '../../src/features/scripts/ScriptWorkshopPage';
import { scriptsApi } from '../../src/features/scripts/transport';
import { HttpFailure } from '../../src/shared/http';
import { mockDialogMethods } from '../fixtures/dialog';

const source: CustomScriptDto = {
  id: 'local-source', name: '暮色', roles: ['imp', 'chef', 'soldier', 'empath', 'poisoner'], minPlayers: 5, maxPlayers: 5,
  creatorId: 'writer', creatorDisplayName: '拾光', derivedFromId: null, createdAt: 1, updatedAt: 2, refCount: 1, held: true,
};
const item: ScriptPoolItem = {
  id: 'publication', revision: 3, publishedAt: 10, description: '一桌五人', mine: false, collections: 1, collected: false, reported: false,
  snapshot: { name: source.name, roles: source.roles, minPlayers: 5, maxPlayers: 5, author: '拾光', publisher: '同伴', playable: [5] },
};
const button = (name: string) => screen.getByRole('button', { name });
beforeEach(() => {
  mockDialogMethods();
  localStorage.clear();
  vi.spyOn(scriptsApi, 'list').mockResolvedValue([source]);
  vi.spyOn(scriptsApi, 'pool').mockResolvedValue({ items: [item], more: false });
  vi.spyOn(scriptsApi, 'poolAction').mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('游客主动切到剧本广场才能读取列表，预览没有编辑和管理操作，登录前不写入', async () => {
  const login = vi.fn();
  render(<ScriptWorkshopPage guest onLogin={login} onHome={() => {}} />);
  await screen.findByText('剧本库还是空的');
  expect(scriptsApi.pool).not.toHaveBeenCalled();
  fireEvent.click(button('剧本广场'));
  fireEvent.click(await screen.findByRole('button', { name: '预览「暮色」' }));
  const preview = within(screen.getByRole('dialog'));
  expect(preview.getByText('厨师')).toBeDefined();
  expect(preview.queryByRole('button', { name: /移除|下架|举报/ })).toBeNull();
  fireEvent.click(button('登录后收录'));
  expect(login).toHaveBeenCalledOnce();
  expect(scriptsApi.list).not.toHaveBeenCalled();
  expect(scriptsApi.poolAction).not.toHaveBeenCalled();
});

it('撤回后的重新发布需要确认，版本冲突保留简介且不会静默改发新版', async () => {
  vi.mocked(scriptsApi.list).mockResolvedValue([{ ...source,
    publication: { id: item.id, status: 'withdrawn', description: item.description, revision: 3 },
  }]);
  vi.mocked(scriptsApi.poolAction).mockRejectedValue(new HttpFailure('conflict', 409, 'version-conflict'));
  render(<ScriptWorkshopPage onHome={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: '发布' }));
  const dialog = within(screen.getByRole('dialog'));
  const field = dialog.getByRole('textbox');
  expect(field).toHaveProperty('value', item.description);
  fireEvent.change(field, { target: { value: '新版简介' } });
  expect(scriptsApi.poolAction).not.toHaveBeenCalled();
  fireEvent.click(button('确认发布'));
  await dialog.findByRole('alert');
  expect(field).toHaveProperty('value', '新版简介');
  expect(scriptsApi.poolAction).toHaveBeenCalledExactlyOnceWith({
    action: 'publish', sourceId: source.id, sourceUpdatedAt: source.updatedAt, previous: 3, restoring: true, description: '新版简介',
  });
});

it('收录使用所见公共版本，容量不足时保留筛选和预览', async () => {
  vi.mocked(scriptsApi.poolAction).mockRejectedValue(new HttpFailure('full', 409, 'script-limit-reached'));
  render(<ScriptWorkshopPage onHome={() => {}} />);
  fireEvent.click(button('剧本广场'));
  fireEvent.change(screen.getByLabelText('适用人数'), { target: { value: '5' } });
  await waitFor(() => expect(scriptsApi.pool).toHaveBeenLastCalledWith(expect.objectContaining({ players: 5 }), expect.anything()));
  fireEvent.click(await screen.findByRole('button', { name: '预览「暮色」' }));
  fireEvent.click(button('加入云端剧本'));
  expect((await screen.findByRole('alert')).textContent).toContain('云端剧本已达上限');
  expect(scriptsApi.poolAction).toHaveBeenCalledWith({ action: 'collect', id: item.id, revision: item.revision });
  fireEvent.click(button('返回列表'));
  expect(screen.getByLabelText('适用人数')).toHaveProperty('value', '5');
});
