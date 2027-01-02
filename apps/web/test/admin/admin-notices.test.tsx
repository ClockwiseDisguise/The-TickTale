// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { noticeInputSchema, type AdminNotice, type NoticeInput } from '@ticktale/protocol';
import { AdminNotices } from '../../src/features/admin/AdminNotices';
import { adminTabFromHash } from '../../src/features/admin/AdminNavigation';
import { APP_VERSION } from '../../src/shared/appVersion';
import { mockDialogMethods } from '../fixtures/dialog';
import { render } from './renderWithToast';

const now = Date.parse('2026-12-28T12:00:00+08:00');
const maintenance: AdminNotice = {
  title: '语音维护', summary: '语音服务升级', body: '', state: 'published', publishAt: now - 1000, updatedAt: now - 1000,
  id: 'maintenance', revision: 3, reminderRevision: 2, updatedBy: 'manager', kind: 'maintenance', scopes: ['voice'],
  startsAt: now + 3_600_000, endsAt: now + 7_200_000, outcome: 'planned',
};

beforeEach(mockDialogMethods);
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function open(initial: AdminNotice[] = [], conflict = false) {
  let notices = initial;
  const changes: NoticeInput[] = [];
  const fetcher = vi.fn(async (path: string, init: RequestInit) => {
    if (path === '/api/admin/notices' && init.method === 'GET') return Response.json({ now, notices });
    if (path === '/api/admin/notices/maintenance/history') return Response.json({ now, notices: initial });
    const payload = JSON.parse(String(init.body));
    const previous = notices.find(item => path === '/api/admin/notices/' + item.id);
    if (init.method === 'PATCH' && (conflict || previous?.revision !== payload.revision)) {
      notices = [{ ...maintenance, revision: 4, title: '其他管理员的公告' }];
      return Response.json({ error: { code: 'invalid-request', message: '公告已被修改' } }, { status: 409 });
    }
    const input = noticeInputSchema.parse(init.method === 'POST' ? payload : payload.input);
    changes.push(input);
    const saved = { ...input, id: previous?.id ?? 'new-' + changes.length, updatedAt: now, updatedBy: 'manager',
      revision: (previous?.revision ?? 0) + 1, reminderRevision: 1 };
    notices = [saved, ...notices.filter(entry => entry.id !== saved.id)];
    return Response.json(saved);
  });
  vi.stubGlobal('fetch', fetcher);
  render(<AdminNotices />);
  await screen.findByText(initial[0]?.title ?? '还没有公告');
  return changes;
}

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const fill = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const saved = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

it('opens both the current module and old reminder bookmarks', () => {
  expect(adminTabFromHash('#admin/notices')).toBe('notices');
  expect(adminTabFromHash('#admin/banner')).toBe('notices');
});

it('previews a pin and lets an administrator unpin from the list', async () => {
  const changes = await open([maintenance]);
  press('编辑');
  fireEvent.click(screen.getByLabelText('置顶公告'));
  press('更新公告');
  expect(within(screen.getByRole('article')).getByText('置顶')).toBeTruthy();
  press('确认更新');
  await saved();
  const list = within(screen.getByRole('list', { name: '公告列表' }));
  expect(await list.findByText('置顶')).toBeTruthy();
  press('管理「语音维护」');
  press('取消置顶');
  await waitFor(() => expect(list.queryByText('置顶')).toBeNull());
  expect(changes).toMatchObject([
    { pinned: true, publishAt: maintenance.publishAt }, { pinned: false, publishAt: maintenance.publishAt },
  ]);
});

it('converts Beijing dates, excludes all-site scope and requires confirmation before scheduling', async () => {
  const changes = await open();
  const onChange = vi.fn();
  window.addEventListener('ticktale:notices-changed', onChange, { once: true });
  press('新建维护公告');
  fill('标题', '语音升级');
  fill(/^摘要/, '部分语音频道可能中断');
  fill('维护开始', '2026-12-29T02:00');
  fill('预计结束', '2026-12-29T03:00');
  fireEvent.click(screen.getByLabelText('语音服务'));
  expect((screen.getByLabelText('全站') as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getByLabelText('指定发布时间'));
  fill('发布时间', '2026-12-29T04:00');
  press('定时发布');
  expect(screen.getByRole('alert').textContent).toMatch(/结束时间/);
  fill('发布时间', '2026-12-29T01:00');
  press('定时发布');
  expect(screen.getByRole('article').textContent).toContain('部分语音频道可能中断');
  expect(changes).toHaveLength(0);
  press('确认发布');
  await saved();
  expect(changes).toMatchObject([{ state: 'published', kind: 'maintenance', scopes: ['voice'],
    startsAt: Date.parse('2026-12-28T18:00Z'), publishAt: Date.parse('2026-12-28T17:00Z') }]);
  expect(onChange).toHaveBeenCalledOnce();
  expect(within(await screen.findByRole('list', { name: '公告列表' })).getByText('待发布')).toBeTruthy();
});

it('preserves publication on postponement and withdraws the notice on completion', async () => {
  const changes = await open([maintenance]);
  press('编辑');
  press('延期 30 分钟');
  press('更新公告');
  press('确认更新');
  await saved();
  expect(changes[0]).toMatchObject({ publishAt: maintenance.publishAt, endsAt: maintenance.endsAt + 1_800_000, outcome: 'planned' });
  press('编辑');
  fill('维护状态', 'completed');
  press('完成并撤下');
  expect(screen.queryByText(/所有访客和玩家都能看到/)).toBeNull();
  press('确认撤下');
  await saved();
  expect(changes[1]).toMatchObject({ state: 'withdrawn', publishAt: null, outcome: 'completed' });
  press('管理「语音维护」');
  expect(screen.queryByRole('button', { name: '复制公开链接' })).toBeNull();
  press('撰写关联日志');
  expect((screen.getByLabelText('关联维护') as HTMLSelectElement).value).toBe(maintenance.id);
});

it('edits a single maintenance schedule, validates repeat times and keeps the original when resetting a copy', async () => {
  const changes = await open([maintenance]);
  press('编辑');
  expect(screen.getByRole('button', { name: '提醒策略', expanded: false }).textContent).toContain('60、15、5 分钟');
  press('提醒策略');
  fill('大厅横幅', 'before');
  fill(/^大厅提前时间/, '120');
  fill(/^房间首次提醒提前时间/, '10');
  press('更新公告');
  expect(screen.getByRole('alert').textContent).toMatch(/小于房间首次提醒/);
  expect(changes).toHaveLength(0);
  press('移除再次提醒节点 1');
  press('添加节点');
  fill(/^再次提醒节点 2/, '7');
  fireEvent.click(screen.getByLabelText('维护开始时再次提醒'));
  fill(/^大厅横幅保留时间/, '0');
  press('更新公告');
  const preview = screen.getByRole('dialog', { name: '确认更新公告' });
  expect(preview.textContent).toContain('10、7、5 分钟');
  press('确认更新');
  await saved();
  press('管理「语音维护」');
  press('复制为新公告');
  expect(screen.getByRole('button', { name: '提醒策略' }).textContent).toContain('大厅提前 120 分钟');
  press('提醒策略');
  press('恢复默认');
  expect((screen.getByLabelText('维护开始时再次提醒') as HTMLInputElement).checked).toBe(true);
  fill('标题', '另一场维护');
  press('保存草稿');
  await saved();
  expect(changes[0]).toMatchObject({ reminderPolicy: {
    lobbyLeadMinutes: 120, roomLeadMinutes: 10, repeatMinutes: [7, 5], remindAtStart: false, recoveryHours: 0,
  } });
  expect(changes[1]).not.toHaveProperty('reminderPolicy');
});

it('offers live maintenance links and persists manual section and item order for releases', async () => {
  const changes = await open([maintenance, { ...maintenance, id: 'draft', title: '未发布维护', state: 'draft' }]);
  press('新建更新日志');
  expect((screen.getByLabelText(/^版本号/) as HTMLInputElement).value).toBe(APP_VERSION);
  expect(within(screen.getByLabelText('关联维护')).queryByRole('option', { name: /未发布维护/ })).toBeNull();
  fill('关联维护', maintenance.id);
  fill('标题', '房间体验');
  fill(/^摘要/, '更新了房间菜单');
  fill('新增第 1 条', '快捷操作');
  press('添加条目');
  fill('新增第 2 条', '剧本入口');
  press('上移新增第 2 条');
  press('添加分组');
  fill('优化第 1 条', '菜单');
  press('上移优化分组');
  press('立即发布');
  press('确认发布');
  await saved();
  expect(changes).toMatchObject([{ kind: 'release', version: APP_VERSION, maintenanceId: maintenance.id,
    sections: [{ category: '优化', items: ['菜单'] }, { category: '新增', items: ['剧本入口', '快捷操作'] }] }]);
});

it('keeps a conflicting edit available to save as a new draft', async () => {
  const changes = await open([maintenance], true);
  press('编辑');
  fill('标题', '我的修订');
  press('更新公告');
  press('确认更新');
  const draft = await screen.findByRole('button', { name: '另存为草稿' });
  fireEvent.click(draft);
  await saved();
  expect(changes).toMatchObject([{ state: 'draft', title: '我的修订' }]);
  expect(screen.getByText('其他管理员的公告')).toBeTruthy();
});

it('copies an announcement into an independent draft without the original expiry', async () => {
  const changes = await open();
  press('新建站内公告');
  fill('标题', '活动提醒');
  fill(/^摘要/, '周末活动');
  fill('提醒级别', 'important');
  fill(/^截止时间/, '2026-12-30T10:00');
  press('立即发布');
  press('确认发布');
  await saved();
  press('管理「活动提醒」');
  press('复制为新公告');
  fill('标题', '下一场活动');
  press('保存草稿');
  await saved();
  expect(screen.getByText('活动提醒')).toBeTruthy();
  expect(changes).toMatchObject([
    { kind: 'announcement', priority: 'important', expiresAt: Date.parse('2026-12-30T02:00Z'), state: 'published' },
    { kind: 'announcement', priority: 'important', expiresAt: null, state: 'draft', title: '下一场活动' },
  ]);
});

it('allows history review, withdrawal and archiving without discarding previous content', async () => {
  const changes = await open([maintenance]);
  press('管理「语音维护」');
  press('操作历史');
  expect(await screen.findByText('manager')).toBeTruthy();
  press('关闭弹窗');
  press('管理「语音维护」');
  press('撤下公告');
  press('确认撤下');
  await saved();
  press('管理「语音维护」');
  press('归档公告');
  press('确认归档');
  await saved();
  expect(changes).toMatchObject([{ state: 'withdrawn', title: '语音维护' }, { state: 'archived', title: '语音维护' }]);
});
