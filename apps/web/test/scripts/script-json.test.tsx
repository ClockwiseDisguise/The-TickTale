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

it('兼容社区剧本工具、旧版数字编号和翻译包，按角色 ID 去重', () => {
  const roster = parseScriptJson(JSON.stringify([
    { id: '20236_122', name_id: 'noble', name: '贵族' }, 'pixieButton', 'fortune_teller_button',
    'zh_CN_scarletwoman', 'zh_TW_nodashii', 'ru_RU_washerwoman', 'no_dashii_gstone',
    'custom_imp', 'unknownButton', 'zh_CN_unknown', 'xizi_new', 'jinweijun2',
  ]));
  expect(roster.roles).toEqual(['noble', 'pixie', 'fortuneteller', 'scarlet-woman', 'no-dashii', 'washerwoman',
    'custom_imp', 'unknownbutton', 'zh_cn_unknown', 'xizi_new', 'jinweijun2']);
  expect(roster.duplicates).toBe(1);
});

it('按明确的中英文名称和别名识别角色，已有 ID 优先', () => {
  const roster = parseScriptJson(JSON.stringify([
    '贵族', { id: '镜像双子' }, { name: '诺－达鲺' }, 'Devil’s Advocate', 'Ｐｉｔ－Ｈａｇ',
    { roleId: '小精灵' }, { characterId: 'Favored Consort' }, { id: 'monk', name: '小恶魔', name_id: 'imp' },
  ]));
  expect(roster.roles).toEqual(['noble', 'eviltwin', 'no-dashii', 'devilsadvocate', 'pithag', 'pixie', 'chongfei', 'monk']);
});

it('只从单份剧本读取角色数组，标题优先使用 _meta，再使用外层名称和文件名', () => {
  const roles = ['贵族', { id: 'imp' }];
  for (const key of ['roles', 'characters', 'script', 'content']) {
    expect(parseScriptJson(JSON.stringify({ name: '夜场', [key]: roles }), '备用.json'))
      .toMatchObject({ name: '夜场', roles: ['noble', 'imp'] });
  }
  expect(parseScriptJson(JSON.stringify({ script: { name: '旧名', roles: [{ id: '_meta', name: '新名' }, 'imp'] } })).name).toBe('新名');
  const content = JSON.stringify([{ role_id: 'imp' }, { character_id: 'chef' }]);
  expect(parseScriptJson(JSON.stringify({ title: '旧格式', content }))).toMatchObject({ name: '旧格式', roles: ['imp', 'chef'] });
  expect(parseScriptJson('{"roles":["imp"]}', '备用.JSON').name).toBe('备用');
  expect(() => parseScriptJson('{"roles":["chef"],"characters":["imp"]}')).toThrow(/多个/);
  expect(() => parseScriptJson('[{"id":"one","roles":["imp"]},{"id":"two","roles":["chef"]}]')).toThrow(/一份剧本/);
  expect(() => parseScriptJson('{"firstNight":["imp"]}')).toThrow(/角色数组/);
});

it('将相克与特殊规则单独计数，不把它们当角色，也不按 id 后缀猜测规则', () => {
  const roster = parseScriptJson(JSON.stringify([{ id: '_meta', name: '瞒天过海v9.0.0' }, 'noble_gstone', 'pixie_gstone',
    { id: '40_meta', team: 'A jinxed' }, { id: '41_meta', team: 'jinx' }, { team: 'special_rule' }, '42_meta']));
  expect(roster).toMatchObject({ roles: ['noble', 'pixie', '42_meta'], ignoredRules: 3 });
  expect(() => parseScriptJson('[{"team":"jinx"}]')).toThrow(/没有角色/);
});

it('拒绝损坏或空的剧本、无效条目和超过保存上限的阵容', () => {
  expect(() => parseScriptJson('[')).toThrow(/格式/);
  expect(() => parseScriptJson('{}')).toThrow(/角色数组/);
  expect(() => parseScriptJson('[{"id":"_meta"}]')).toThrow(/没有角色/);
  expect(() => parseScriptJson('["imp",null]')).toThrow(/第 2 项/);
  expect(() => parseScriptJson('["imp",{"id":"../chef"}]')).toThrow(/第 2 项/);
  expect(() => parseScriptJson('{"roles":[{"id":"../chef","name":"厨师","name_id":"chef"}]}')).toThrow(/第 1 项/);
  expect(() => parseScriptJson('[{"name":"不认识的角色"}]')).toThrow(/第 1 项/);
  expect(() => parseScriptJson(JSON.stringify(Array.from({ length: 101 }, (_, i) => 'role' + i)))).toThrow(/100/);
});

it('陌生 ID 需确认才按同名角色匹配，跳过阵营冲突，应用前重新去重和校验人数', () => {
  const select = vi.fn();
  render(<RoomScriptTools guest snapshot={hostSnapshot()} disabled={false} onSelect={select} />);
  fireEvent.click(screen.getByRole('button', { name: '导入 JSON' }));
  const input = screen.getByLabelText('粘贴剧本 JSON');
  const content = [{ id: 'other1', name: '小恶魔', team: 'demon' }, { id: 'other2', name: '间谍', team: 'demon' },
    { id: 'other3', name: '共情者' }, 'empath', 'librarian', 'fortune_teller', 'poisoner', { id: '40_meta', team: 'jinx' }];
  fireEvent.change(input, { target: { value: JSON.stringify({ name: '旧版', content }) } });
  const apply = screen.getByRole('button', { name: '应用到本局' }) as HTMLButtonElement;
  expect(apply.disabled).toBe(true);
  expect(screen.getByText(/将跳过.*other1.*other2.*other3/)).toBeTruthy();
  expect(screen.getByText(/1 条相克或特殊规则/)).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox', { name: /按名称匹配/ }));
  expect(screen.getByText(/将跳过 1 .*other2/)).toBeTruthy();
  expect(screen.getByText(/已合并 1 个重复项/)).toBeTruthy();
  expect(apply.disabled).toBe(false);
  fireEvent.change(input, { target: { value: JSON.stringify(content) } });
  expect(apply.disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox', { name: /按名称匹配/ }));
  fireEvent.click(apply);
  expect(select).toHaveBeenCalledWith(expect.objectContaining({ roles: ['imp', 'empath', 'librarian', 'fortuneteller', 'poisoner'] }));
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
