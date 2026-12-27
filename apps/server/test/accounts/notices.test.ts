import { adminNoticeListSchema, adminNoticeSchema, maintenanceSnapshotSchema, noticeListSchema, noticeStatus, type NoticeInput } from '@ticktale/protocol';
import { afterEach, expect, it } from 'vitest';
import { createAccountHttpTestKit } from '../support/account-http-test-kit.js';

const { startServer, request, closeServers } = createAccountHttpTestKit();
afterEach(closeServers);
const maintenance = {
  kind: 'maintenance', title: '服务器维护', summary: '重启时联机对局将中断', body: '请合理安排时间',
  publishAt: 1_001_000, startsAt: 1_010_000, endsAt: 1_020_000, state: 'published', scopes: ['online'], outcome: 'planned',
} satisfies NoticeInput;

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
  await post({ ...maintenance, startsAt: now + 86_400_000, endsAt: now + 90_000_000 });
  await post(maintenance);
  const value = await snapshot();
  expect(value.notices).toHaveLength(1);
  expect(value.expiresAt).toBeGreaterThan(now);
  now += 12 * 3_600_000;
  expect((await snapshot()).notices).toEqual([]);
});
