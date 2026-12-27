import { siteBannerSchema } from '@ticktale/protocol';
import { afterEach, expect, it } from 'vitest';
import { createAccountHttpTestKit } from '../support/account-http-test-kit.js';

const { startServer, request, closeServers } = createAccountHttpTestKit();
afterEach(closeServers);

it('only admins can publish and withdraw a banner alongside pending counts', async () => {
  const server = await startServer();
  const patch = (content: string, cookie = server.adminCookie) =>
    request(server, '/api/admin/banner', { method: 'PATCH', cookie, body: { content } });
  const pending = async () => (await request(server, '/api/friends/pending-count', { cookie: server.userCookie })).json();
  expect((await patch('禁止', server.userCookie)).status).toBe(403);
  expect((await patch('x'.repeat(161))).status).toBe(400);
  const banner = siteBannerSchema.parse(await (await patch(' 维护通知 ')).json());
  expect(banner).toEqual({ content: '维护通知', updatedAt: expect.any(Number) });
  expect(await pending()).toEqual({ requests: 0, invitations: 0, banner });
  expect(await (await patch('维护通知')).json()).toEqual(banner);
  await patch(' ');
  expect(await pending()).toEqual({ requests: 0, invitations: 0 });
  expect(siteBannerSchema.parse(await (await patch('维护通知')).json()).updatedAt).toBeGreaterThan(banner.updatedAt);
});
