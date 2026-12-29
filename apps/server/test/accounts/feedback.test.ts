import type { FeedbackPage } from '@ticktale/protocol';
import { afterEach, expect, it } from 'vitest';
import { createAccountHttpTestKit } from '../support/account-http-test-kit.js';

const { startServer, request, closeServers } = createAccountHttpTestKit();
afterEach(closeServers);

it('shares feedback while protecting moderation, quotas and ban records', async () => {
  const server = await startServer();
  const { userCookie: user, adminCookie: admin } = server;
  const path = '/api/feedback';
  const post = (body: unknown, cookie = user) => request(server, path, { method: 'POST', cookie, body }).then(r => r.status);
  const page = async (cookie = user) => (await request(server, path, { cookie })).json() as Promise<FeedbackPage>;
  expect((await request(server, path)).status).toBe(401);
  const add = { action: 'add', kind: 'bug', content: '提交失败' };
  expect(await post({ ...add, content: '  ' })).toBe(400);
  for (const kind of ['feature', 'bug', 'role']) expect(await post({ ...add, kind })).toBe(200);
  expect(await post(add)).toBe(409);
  const { id, userId } = (await page(admin)).items[0]!;
  expect((await page()).items[0]).not.toHaveProperty('userId');
  const first = (await page()).items[0]!;
  const readAfter = async (query: string) => (await request(server, path + query, { cookie: user })).json() as Promise<FeedbackPage>;
  expect((await readAfter('?sort=oldest')).items.at(-1)?.id).toBe(first.id);
  expect((await readAfter('?kind=bug&status=pending&mine=1')).items).toHaveLength(1);
  expect((await readAfter('?kind=bug&status=done')).items).toHaveLength(0);
  expect((await request(server, path + '?sort=invalid', { cookie: user })).status).toBe(400);
  expect((await request(server, path + '?sort=likes&before=1:a', { cookie: user })).status).toBe(400);
  const rest = (await readAfter('?before=' + first.createdAt + ':' + first.id)).items;
  expect(rest).toHaveLength(2);
  expect((await readAfter('?offset=1')).items).toEqual(rest);
  const like = { action: 'like', id, liked: true };
  expect(await (await request(server, path, { method: 'POST', cookie: admin, body: like })).json())
    .toMatchObject({ likes: 1, liked: true });
  expect((await request(server, path + '?before=bad', { cookie: user })).status).toBe(400);
  expect((await readAfter('?sort=likes&before=' + first.createdAt + ':' + id + ':1')).items).toEqual(rest);
  await post(like, admin);
  expect((await page()).items[0]).toMatchObject({ likes: 1, liked: false });
  await post({ ...like, liked: false }, admin);
  expect((await page()).items[0]?.likes).toBe(0);
  const mark = { action: 'mark', id, status: 'working' };
  const ban = { action: 'block', id: userId, blocked: true };
  const remove = { action: 'remove', id };
  for (const action of [mark, ban]) expect(await post(action)).toBe(403);
  const edit = { action: 'edit', id, kind: 'feature', content: ' 补充说明 ' };
  expect(await post({ ...edit, content: '  ' })).toBe(400);
  expect(await post({ ...mark, status: 'needsInfo' }, admin)).toBe(200);
  expect(await post({ ...edit, status: 'done' })).toBe(200);
  expect(await readAfter('?status=needsInfo')).toMatchObject({
    pending: 3, items: [{ id, kind: 'feature', content: '补充说明', mine: true }],
  });
  expect(await post({ ...edit, content: '管理员修订' }, admin)).toBe(200);
  expect((await page()).items[0]).toMatchObject({ content: '管理员修订', mine: true });
  expect(await post({ ...mark, status: 'duplicate' }, admin)).toBe(200);
  expect(await readAfter('?status=duplicate')).toMatchObject({ pending: 2, items: [{ id }] });
  expect(await post(mark, admin)).toBe(200);
  expect(await post(add)).toBe(409);
  expect(await post({ ...mark, status: 'done' }, admin)).toBe(200);
  expect(await post(add)).toBe(200);
  expect(await post(ban, admin)).toBe(200);
  expect(await post(edit)).toBe(403);
  expect(await post(remove, admin)).toBe(200);
  expect(await post(add)).toBe(403);
  expect(await page()).toMatchObject({ blocked: true, bans: [] });
  expect((await page(admin)).bans).toHaveLength(1);
  expect(await post({ ...ban, blocked: false }, admin)).toBe(200);
  expect(await post(like)).toBe(404);
  expect(await post(add, admin)).toBe(200);
  const other = (await page(admin)).items.find(item => item.mine)!;
  expect(await post({ ...edit, id: other.id, admin: true })).toBe(403);
  expect(await post({ ...remove, id: other.id })).toBe(403);
  const own = (await page()).items.find(item => item.mine)!;
  expect(await post({ ...remove, id: own.id })).toBe(200);
  expect(await post({ ...edit, id: own.id })).toBe(404);
  expect((await page()).pending).toBe(2);
})
