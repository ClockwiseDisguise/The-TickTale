import { adminNoticeListSchema, adminNoticeSchema, maintenanceSnapshotSchema, noticeListSchema, noticeStatus, type NoticeInput } from '@ticktale/protocol';
import { afterEach, expect, it } from 'vitest';
import { createAccountHttpTestKit } from '../support/account-http-test-kit.js';

const { startServer, request, closeServers } = createAccountHttpTestKit();
afterEach(closeServers);
const maintenance = {
  kind: 'maintenance', title: '服务器维护', summary: '重启时联机对局将中断', body: '请合理安排时间',
  publishAt: 1_001_000, startsAt: 1_010_000, endsAt: 1_020_000, state: 'published', scopes: ['online'], outcome: 'planned',
} satisfies NoticeInput;
const defaultPolicy = { lobbyLeadMinutes: null, roomLeadMinutes: 60, repeatMinutes: [15, 5], remindAtStart: true, recoveryHours: 24 };

it('pins an older release without replacing the latest update or restarting reminders', async () => {
  let now = 1_000_000;
  const server = await startServer({}, { now: () => now });
  const cookie = server.adminCookie;
  const post = async (body: NoticeInput) => adminNoticeSchema.parse(await (await request(server, '/api/admin/notices',
    { method: 'POST', cookie, body })).json());
  const feed = async (query = '') => noticeListSchema.parse(await (await request(server, '/api/notices' + query)).json()).notices;
  const linked = await post({ ...maintenance, publishAt: null });
  const release = { kind: 'release', state: 'published', title: '魔典', version: '0.1.0', summary: '查看历史',
    body: '', publishAt: null, maintenanceId: linked.id, sections: [{ category: '新增', items: ['查看魔典'] }] } satisfies NoticeInput;
  const old = await post(release);
  now += 100;
  const latest = await post({ ...release, version: '0.2.0', maintenanceId: null });
  await request(server, '/api/admin/notices/' + linked.id, {
    method: 'PATCH', cookie, body: { revision: linked.revision, input: { ...maintenance, state: 'withdrawn' } },
  });
  const pin = async (revision: number, pinned: boolean) => adminNoticeSchema.parse(await (await request(server,
    '/api/admin/notices/' + old.id, { method: 'PATCH', cookie, body: { revision, input: { ...release, pinned } } })).json());
  now += 100;
  const pinned = await pin(old.revision, true);
  expect(pinned.reminderRevision).toBe(old.reminderRevision);
  expect(await feed()).toMatchObject([{ id: old.id, pinned: true, updatedAt: old.updatedAt, maintenanceId: null }, { id: latest.id }]);
  expect(await feed('?active=1')).toMatchObject([{ id: latest.id }]);
  await pin(pinned.revision, false);
  expect(await feed()).toMatchObject([{ id: latest.id }, { id: old.id, pinned: false }]);
});

it('keeps draft, schedule, private history and operator out of public reads, independent of friend counts', async () => {
  let now = 1_000_000;
  const server = await startServer({}, { now: () => now });
  const cookie = server.adminCookie;
  const post = (body: NoticeInput, actor = cookie) => request(server, '/api/admin/notices', { method: 'POST', cookie: actor, body });
  const feed = async () => noticeListSchema.parse(await (await request(server, '/api/notices')).json()).notices;
  expect((await request(server, '/api/admin/notices')).status).toBe(401);
  expect((await post(maintenance, server.userCookie)).status).toBe(403);
  expect((await post({ ...maintenance, endsAt: 5 })).status).toBe(400);
  await post({ ...maintenance, state: 'draft' });
  const article = adminNoticeSchema.parse(await (await post(maintenance)).json());
  expect(await feed()).toEqual([]);
  now = maintenance.publishAt;
  expect(await feed()).toMatchObject([{ id: article.id, title: maintenance.title }]);
  expect(await (await request(server, '/api/friends/pending-count', { cookie: server.userCookie })).json())
    .toEqual({ requests: 0, invitations: 0 });
  const update = (revision: number, input: NoticeInput) => request(server, '/api/admin/notices/' + article.id,
    { method: 'PATCH', cookie, body: { revision, input } });
  now += 50;
  const edit = adminNoticeSchema.parse(await (await update(1, { ...maintenance, title: '维护预告', publishAt: null })).json());
  expect(edit.publishAt).toBe(article.publishAt);
  expect(edit.reminderRevision).toBe(article.reminderRevision);
  expect((await update(1, maintenance)).status).toBe(409);
  const delayed = adminNoticeSchema.parse(await (await update(2, { ...maintenance, endsAt: 1_030_000 })).json());
  expect(delayed.reminderRevision).toBeGreaterThan(edit.reminderRevision);
  const history = '/api/admin/notices/' + article.id + '/history';
  expect((await request(server, history, { cookie: server.userCookie })).status).toBe(403);
  expect(adminNoticeListSchema.parse(await (await request(server, history, { cookie })).json()).notices.map(n => n.revision)).toEqual([3, 2, 1]);
  now = 1_030_001;
  expect(noticeStatus((await feed())[0]!, now)).toBe('overdue');
  await update(3, { ...maintenance, state: 'withdrawn' });
  expect(await feed()).toEqual([]);
});

it('exposes only recent relevant public maintenance in the downtime snapshot and never fabricates recovery', async () => {
  let now = maintenance.startsAt;
  const server = await startServer({}, { now: () => now });
  const post = (body: NoticeInput) => request(server, '/api/admin/notices', { method: 'POST', cookie: server.adminCookie, body });
  const release = { kind: 'release', state: 'published', title: '魔典', version: '0.1.0', summary: '查看历史',
    body: '', publishAt: null, maintenanceId: null, sections: [{ category: '新增', items: ['查看魔典'] }] } satisfies NoticeInput;
  const snapshot = async () => maintenanceSnapshotSchema.parse(await (await request(server, '/api/notices/maintenance')).json());
  expect((await post(release)).ok).toBe(true);
  expect((await post(release)).status).toBe(409);
  await post({ ...maintenance, outcome: 'cancelled' });
  await post({ ...maintenance, state: 'draft' });
  await post({ ...maintenance, startsAt: now + 86_400_000, endsAt: now + 90_000_000,
    reminderPolicy: { ...defaultPolicy, roomLeadMinutes: 10_080 } });
  await post(maintenance);
  const short = { ...defaultPolicy, lobbyLeadMinutes: 0, roomLeadMinutes: 1, repeatMinutes: [] };
  await post({ ...maintenance, title: '即将停机', startsAt: now + 3_600_000, endsAt: now + 7_200_000, reminderPolicy: short });
  const value = await snapshot();
  expect(value.notices.map(item => item.title).sort()).toEqual(['即将停机', '服务器维护']);
  expect(value.notices.find(item => item.title === '即将停机')?.reminderPolicy).toEqual(short);
  expect(value.expiresAt).toBeGreaterThan(now);
  now += 12 * 3_600_000;
  expect((await snapshot()).notices).toEqual([]);
});

it('validates reminder policies and preserves distinct reminder revisions only for effective changes', async () => {
  const server = await startServer({}, { now: () => maintenance.publishAt });
  const cookie = server.adminCookie;
  const path = '/api/admin/notices';
  const created = adminNoticeSchema.parse(await (await request(server, path, { method: 'POST', cookie, body: maintenance })).json());
  const itemPath = path + '/' + created.id;
  const update = (revision: number, input: NoticeInput) => request(server, itemPath, { method: 'PATCH', cookie, body: { revision, input } });
  for (const repeatMinutes of [[15, 15], [60], [0], [1, 2, 3, 4, 5, 6, 7, 8, 9]]) {
    expect((await update(1, { ...maintenance, reminderPolicy: { ...defaultPolicy, repeatMinutes } })).status).toBe(400);
  }
  const asDefault = adminNoticeSchema.parse(await (await update(1, { ...maintenance, reminderPolicy: defaultPolicy })).json());
  expect(asDefault.reminderRevision).toBe(created.reminderRevision);
  const policy = { ...defaultPolicy, roomLeadMinutes: 30, repeatMinutes: [2, 10] };
  const changed = adminNoticeSchema.parse(await (await update(2, { ...maintenance, reminderPolicy: policy })).json());
  expect(changed.reminderRevision).toBeGreaterThan(asDefault.reminderRevision);
  const sorted = { ...policy, repeatMinutes: [10, 2] };
  const copy = adminNoticeSchema.parse(await (await update(3, { ...maintenance, body: '已调整措辞', reminderPolicy: sorted })).json());
  expect(copy.reminderRevision).toBe(changed.reminderRevision);
  const feed = noticeListSchema.parse(await (await request(server, '/api/notices?active=1')).json());
  expect(feed.notices).toMatchObject([{ reminderPolicy: sorted }]);
  const history = adminNoticeListSchema.parse(await (await request(server, itemPath + '/history', { cookie })).json()).notices;
  expect(history).toMatchObject([
    { revision: 4, reminderPolicy: sorted }, { revision: 3, reminderPolicy: sorted },
    { revision: 2, reminderPolicy: defaultPolicy }, { revision: 1 },
  ]);
  expect(history[3]).not.toHaveProperty('reminderPolicy');
});

it('withdraws completed maintenance immediately and keeps history and release links for admins only', async () => {
  const server = await startServer({}, { now: () => maintenance.startsAt });
  const cookie = server.adminCookie;
  const path = '/api/admin/notices';
  const post = async (body: NoticeInput) => adminNoticeSchema.parse(await (await request(server, path, { method: 'POST', cookie, body })).json());
  const plan = await post({ ...maintenance, pinned: true });
  const itemPath = path + '/' + plan.id;
  const completed = adminNoticeSchema.parse(await (await request(server, itemPath, {
    method: 'PATCH', cookie, body: { revision: plan.revision, input: { ...maintenance, pinned: true, outcome: 'completed' } },
  })).json());
  expect(completed).toMatchObject({ outcome: 'completed', state: 'withdrawn', publishAt: null, pinned: false });
  const history = adminNoticeListSchema.parse(await (await request(server, itemPath + '/history', { cookie })).json());
  expect(history.notices).toMatchObject([{ state: 'withdrawn' }, { state: 'published', outcome: 'planned' }]);
  const release = await post({ kind: 'release', state: 'published', title: '更新日志', version: '0.1.0', summary: '语音升级',
    body: '', publishAt: null, maintenanceId: plan.id, sections: [{ category: '优化', items: ['提升音质'] }] });
  expect(release).toMatchObject({ maintenanceId: plan.id });
  for (const query of ['', '?active=1']) {
    const feed = noticeListSchema.parse(await (await request(server, '/api/notices' + query)).json());
    expect(feed.notices).toMatchObject([{ id: release.id, maintenanceId: null }]);
  }
});

it('hides old completed notices regardless of retention and expires only cancellation banners', async () => {
  let now = maintenance.publishAt;
  const server = await startServer({}, { now: () => now });
  const publish = async (body: NoticeInput) => {
    expect((await request(server, '/api/admin/notices', { method: 'POST', cookie: server.adminCookie, body })).status).toBe(201);
  };
  const legacy = await server.services.notices.append({ id: 'legacy', revision: 1, releaseVersion: null, document: {
    ...maintenance, id: 'legacy', revision: 1, reminderRevision: 1, updatedAt: now, updatedBy: 'admin-1',
    title: '旧版', outcome: 'completed', pinned: true, reminderPolicy: { ...defaultPolicy, recoveryHours: 720 },
  } });
  expect(legacy).toBe('saved');
  await publish({ ...maintenance, title: '已恢复', outcome: 'completed' });
  await publish({ ...maintenance, title: '取消', outcome: 'cancelled', reminderPolicy: { ...defaultPolicy, recoveryHours: 48 } });
  await publish({ ...maintenance, title: '预告', startsAt: now + 86_400_000, endsAt: now + 90_000_000,
    reminderPolicy: { ...defaultPolicy, lobbyLeadMinutes: 0, roomLeadMinutes: 1, repeatMinutes: [] } });
  const titles = async (query = '?active=1') => noticeListSchema.parse(await (await request(server, '/api/notices' + query)).json())
    .notices.map(n => n.title);
  expect((await titles()).sort()).toEqual(['取消', '预告']);
  now += 86_400_000;
  expect((await titles()).sort()).toEqual(['取消', '预告']);
  now += 86_400_000;
  expect(await titles()).toEqual(['预告']);
  expect((await titles('')).sort()).toEqual(['取消', '预告']);
});
