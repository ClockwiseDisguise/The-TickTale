// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { exportScriptJson, parseScriptJson } from '../../src/features/scripts/scriptJson';
import { ScriptWorkshopPage } from '../../src/features/scripts/ScriptWorkshopPage';
import { RoomScriptTools } from '../../src/features/game/preparation/RoomScriptEditor';
import { clearToasts } from '../../src/shared/ui/useToast';
import { mockDialogMethods } from '../fixtures/dialog';
import { hostSnapshot } from '../fixtures/snapshots';

beforeEach(mockDialogMethods);
afterEach(() => { cleanup(); clearToasts(); vi.unstubAllGlobals(); });

it('按集石的拼写与顺序往返多词角色、连字符角色和华灯角色，只导出 id', () => {
  const ids = ['no_dashii', 'devils_advocate', 'pit-hag', 'fortune_teller', 'scarlet_woman',
    'lil_monsta', 'al-hadikhia', 'lord_of_typhon', 'dianxiaoer', 'xizi_new', 'jinweijun2'];
  const entries = ids.map(id => ({ id }));
  const roster = parseScriptJson('\uFEFF' + JSON.stringify(entries), '周末.夜场.JSON');
  expect(roster.roles).toEqual(['no-dashii', 'devilsadvocate', 'pithag', 'fortuneteller', 'scarlet-woman',
    'lil-monsta', 'alhadikhia', 'lordoftyphon', 'dianxiaoer', 'xizi_new', 'jinweijun2']);
  const file = exportScriptJson(roster);
  expect(file.filename).toBe('周末.夜场.json');
  expect(JSON.parse(file.json)).toEqual(entries);
});

it('接受字符串、英文角色名与 _meta，按引擎 id 去重且不携带额外字段', () => {
  const roster = parseScriptJson(JSON.stringify([{ id: '_meta', name: '戏/台' },
    "Lil' Monsta", { id: 'lilmonsta' }, 'Mr. Misfortune', 'scarlet-woman', { id: 'imp', ability: '自定义' }]));
  expect(roster).toEqual({ name: '戏/台', roles: ['lil-monsta', 'shaxing', 'scarlet-woman', 'imp'], duplicates: 1 });
  expect(exportScriptJson(roster)).toEqual({ filename: '戏_台.json',
    json: '[{"id":"lil_monsta"},{"id":"shaxing"},{"id":"scarlet_woman"},{"id":"imp"}]' });
});

it('识别集石后缀并与普通写法去重，未收录的角色保留完整 id', () => {
  const roster = parseScriptJson(JSON.stringify([
    { id: 'noble_gstone' }, ' Pixie_GSTONE ', 'no_dashii_gstone', 'pit-hag_gstone',
    'dragon_li_gstone', 'noble', 'no-dashii', 'custom_gstone', 'imp_gstone_extra',
  ]));
  expect(roster.roles).toEqual(['noble', 'pixie', 'no-dashii', 'pithag', 'limao', 'custom_gstone', 'imp_gstone_extra']);
  expect(roster.duplicates).toBe(2);
});

it('拒绝损坏或空的剧本、无效条目和超过保存上限的阵容', () => {
  expect(() => parseScriptJson('[')).toThrow(/格式/);
  expect(() => parseScriptJson('{}')).toThrow(/角色数组/);
  expect(() => parseScriptJson('[{"id":"_meta"}]')).toThrow(/没有角色/);
  expect(() => parseScriptJson('["imp",null]')).toThrow(/第 2 项/);
  expect(() => parseScriptJson('["imp",{"id":"../chef"}]')).toThrow(/第 2 项/);
  expect(() => parseScriptJson(JSON.stringify(Array.from({ length: 101 }, (_, i) => 'role' + i)))).toThrow(/100/);
});

it('工坊从文件打开独立草稿，选留不可用角色，手动保存时才写入剧本库', async () => {
  const create = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (_path: string, options: RequestInit) => {
    if (options.method !== 'POST') return Response.json({ items: [] });
    const body = JSON.parse(String(options.body));
    create(body);
    return Response.json({ script: { ...body, id: 'saved', creatorId: 'author', creatorDisplayName: '甲',
      refCount: 1, derivedFromId: null, held: true, createdAt: 1, updatedAt: 1 } });
  }));
  render(<ScriptWorkshopPage onHome={() => {}} />);
  await screen.findByText('剧本库还是空的');
  fireEvent.click(screen.getByRole('button', { name: '导入 JSON' }));
  const file = new File(['[{"id":"noble_gstone"},{"id":"beggar_gstone"},{"id":"pixie_gstone"}]'], '小镇.json');
  fireEvent.change(screen.getByLabelText('剧本 JSON 文件'), { target: { files: [file] } });
  await screen.findByText(/将跳过.*beggar_gstone/);
  expect(screen.getByText(/小镇 · 将导入 2 名角色/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('粘贴剧本 JSON'), { target: { value: '["imp","beggar","fortune_teller","chef"]' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /保留这些角色/ }));
  fireEvent.click(screen.getByRole('button', { name: '导入为新剧本' }));
  expect(screen.getByDisplayValue('小镇')).toBeTruthy();
  expect(screen.getByRole('button', { name: '移除beggar' })).toBeTruthy();
  expect(create).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(create).toHaveBeenCalledWith({
    name: '小镇', roles: ['imp', 'beggar', 'fortuneteller', 'chef'], minPlayers: 5, maxPlayers: 15,
  }));
  await screen.findByRole('button', { name: '删除' });
  fireEvent.click(screen.getByRole('button', { name: '返回剧本库' }));
  expect(screen.getByRole('button', { name: '导出「小镇」的 JSON' })).toBeTruthy();
});

it('游客可粘贴剧本，替换前提示不可用的角色，只有应用时才修改本局', () => {
  const select = vi.fn();
  render(<RoomScriptTools guest snapshot={hostSnapshot()} disabled={false} onSelect={select} />);
  fireEvent.click(screen.getByRole('button', { name: /自定义剧本/ }));
  fireEvent.click(screen.getByRole('button', { name: '导入 JSON' }));
  const input = screen.getByLabelText('粘贴剧本 JSON');
  const replace = screen.getByRole('button', { name: '替换当前选角' }) as HTMLButtonElement;
  fireEvent.change(input, { target: { value: '["chef"]' } });
  expect(replace.disabled).toBe(true);
  fireEvent.change(input, { target: { value: '["imp","chef_gstone","fortune_teller_gstone","imp_gstone"]' } });
  expect(screen.getByText(/将跳过.*厨师/)).toBeTruthy();
  expect(screen.getByText(/已合并 1 个重复项/)).toBeTruthy();
  fireEvent.click(replace);
  expect(select).not.toHaveBeenCalled();
  expect((screen.getByRole('button', { name: '应用到本局' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '导入 JSON' }));
  fireEvent.change(screen.getByLabelText('粘贴剧本 JSON'), {
    target: { value: '["imp","chef","fortune_teller","imp","poisoner","empath","librarian"]' },
  });
  fireEvent.click(screen.getByRole('button', { name: '替换当前选角' }));
  fireEvent.click(screen.getByRole('button', { name: '应用到本局' }));
  expect(select).toHaveBeenCalledWith(expect.objectContaining({ roles: ['imp', 'fortuneteller', 'poisoner', 'empath', 'librarian'], maxPlayers: 5 }));
});
