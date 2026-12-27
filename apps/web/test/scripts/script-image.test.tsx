// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { interactionDescriptions } from '@ticktale/content/interaction-rules';
import { publicRoleAssetId } from '@ticktale/content/roles';
import { ScriptInfo } from '../../src/features/game/room/ScriptInfo';
import * as renderer from '../../src/features/scripts/scriptImage';
import { layoutScriptImage, lineLength, maxHeight, scriptImageContent } from '../../src/features/scripts/scriptImageLayout';
import { defaultImageOptions } from '../../src/features/scripts/scriptImageOptions';
import { BASE_SCRIPTS, CATEGORY_NAMES, ROLES } from '../../src/shared/roles/catalog';
import { mockDialogMethods } from '../fixtures/dialog';
import { hostSnapshot } from '../fixtures/snapshots';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const measure = (text: string, font: string) => Array.from(text).length * Number(/(\d+)px/.exec(font)![1]);

it.each(BASE_SCRIPTS)('基础剧本《$name》排成一张，中文句末标点不单独成行', script => {
  const { pages } = layoutScriptImage(scriptImageContent(script), measure);
  expect(pages).toHaveLength(1);
  const lines = pages[0]!.sections.flatMap(group => group.rows.flatMap(row => row.entries).flatMap(item => item.lines));
  expect(lines.some(line => /^[，。！？：；、）」”》]/u.test(line))).toBe(false);
});

it('长短不同的技能都在同一个字位折行，单数末项也保持相同栏宽', () => {
  const content = scriptImageContent({ name: '夜雨', minPlayers: 5, maxPlayers: 7, roles: ['Washerwoman', 'Librarian', 'Chef'] });
  const { pages } = layoutScriptImage(content, measure);
  const skills = pages[0]!.sections[0]!.rows.flatMap(row => row.entries);
  expect(skills.map(skill => skill.lines[0]!.length)).toEqual([lineLength, lineLength, lineLength]);
  expect(skills[1]!.lines[1]!.length).toBe(lineLength);
});

it('工坊混排保留跨类型的落点，关闭夜序和相克不影响默认出图', () => {
  const content = scriptImageContent({ name: '夜雨', minPlayers: 5, maxPlayers: 7, roles: ['Spy', 'Alchemist', 'Imp', 'Chef'] });
  const { pages } = layoutScriptImage(content, measure, {
    ...defaultImageOptions, columns: 1, theme: 'astral', grouped: false, showNights: false, showJinxes: false,
  });
  expect(pages[0]!.nights).toEqual([]);
  expect(pages[0]!.sections).toHaveLength(1);
  const rows = pages[0]!.sections[0]!.rows;
  expect(rows.map(row => row.entries.map(item => [item.roleIndex, item.name, item.category]))).toEqual(
    content.roles.map((role, index) => [[index, role.name, role.category]]));
  const normal = layoutScriptImage(content, measure).pages[0]!;
  expect(normal.sections[0]!.rows[0]!.entries.map(entry => entry.roleIndex)).toEqual([1, 3]);
  expect(normal.sections.at(-1)!.title).toBe('相克规则');
  expect(normal.nights[0]!.items).toEqual(content.order.firstNight);
});

it.each([1, 2] as const)('百角色长标题剧本排成 %i 栏，分页后保留每一条技能、相克和两侧夜序', columns => {
  const participants = new Set(interactionDescriptions.flatMap(rule => rule.participants));
  const hasRule = (id: string) => participants.has(publicRoleAssetId(id));
  const roles = ROLES.map(role => role.id).sort((a, b) => Number(hasRule(b)) - Number(hasRule(a))).slice(0, 100);
  const content = scriptImageContent({ name: '风雪夜归人月下客栈'.repeat(8).slice(0, 64), roles, minPlayers: 5, maxPlayers: 15 });
  const { title, pages } = layoutScriptImage(content, measure, { ...defaultImageOptions, columns });
  expect(title.lines.join('')).toBe(content.name);
  expect(title.lines.every(line => line.length > 1 && measure(line, title.font) <= title.width)).toBe(true);
  expect(pages.length).toBeGreaterThan(1);
  expect(pages.every(page => page.height <= maxHeight && page.sections.length)).toBe(true);
  expect(pages.at(-1)!.height).toBeGreaterThan(pages[0]!.height / 2);
  const ordered = Object.keys(CATEGORY_NAMES).flatMap(category => content.roles.filter(role => role.category === category));
  const actual = pages.flatMap(page => page.sections.flatMap(group => group.rows.flatMap(row => row.entries)));
  expect(actual.map(item => [item.name, item.lines.join('')])).toEqual(
    [...ordered, ...content.jinxes].map(item => [item.name, item.text]));
  expect(pages.flatMap(page => page.nights[0]?.items ?? [])).toEqual(content.order.firstNight);
  expect(pages.flatMap(page => page.nights[1]?.items ?? [])).toEqual(content.order.otherNights);
});

it('只导出所选剧本和房间保存的公开相克，翻页后保存对应 PNG 并在关闭时释放图片', async () => {
  mockDialogMethods();
  const generate = vi.spyOn(renderer, 'createScriptImages').mockResolvedValue([new Blob(), new Blob()]);
  const revokeObjectURL = vi.fn();
  vi.stubGlobal('URL', { createObjectURL: vi.fn().mockReturnValueOnce('blob:1').mockReturnValueOnce('blob:2'), revokeObjectURL });
  const base = hostSnapshot();
  const script = { ...base.script!, name: '钟楼/夜雨', roles: ['Alchemist', 'Spy', 'Widow'] };
  const rule = interactionDescriptions.find(rule => rule.id === 'alchemist-spy')!;
  const rules = [{ ...rule, participants: [...rule.participants], revision: 'previous', publicText: '本局保存的间谍规则' }];
  const snapshot = { ...base, script, interactionRules: { version: 'previous', rules } };
  render(<ScriptInfo snapshot={snapshot} choose={() => {}} selection={{
    kind: 'roles', count: 1, eligible: ['Empath'], selected: [], title: '选择角色', complete() {},
  }} />);
  fireEvent.click(screen.getByRole('button', { name: '生成剧本图' }));
  await screen.findByRole('button', { name: '下一张' });
  expect(screen.queryByRole('group', { name: '图片主题' })).toBeNull();
  const [source] = generate.mock.calls[0]!;
  expect(source).toEqual({ id: script.id, name: script.name, minPlayers: script.minPlayers, maxPlayers: script.maxPlayers, roles: script.roles, rules });
  expect(scriptImageContent(source).jinxes.map(rule => rule.text)).toEqual(['本局保存的间谍规则']);
  fireEvent.click(screen.getByRole('button', { name: '下一张' }));
  const download = screen.getByRole('link', { name: '下载本张' });
  expect(download.getAttribute('download')).toBe('钟楼_夜雨-2.png');
  expect(download.getAttribute('href')).toBe('blob:2');
  fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));
  expect(revokeObjectURL.mock.calls.flat()).toEqual(['blob:1', 'blob:2']);
});
