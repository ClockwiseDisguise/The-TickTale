import { png } from './support/image-fixtures.js';
import { createAccountHttpTestKit } from './support/account-http-test-kit.js';
import { afterEach, describe, expect, it } from 'vitest';

const { startServer, request, closeServers } = createAccountHttpTestKit();
afterEach(closeServers);
type TestServer = Awaited<ReturnType<typeof startServer>>;

const WARM = {
  name: '暖白', image: png(325, 150),
  slice: { top: 50, right: 62, bottom: 40, left: 112 }, scaleBp: 620, textColor: '#1F2933',
};

interface ThemeBody {
  theme: {
    id: string; name: string; url: string; width: number; height: number;
    slice: { top: number; right: number; bottom: number; left: number };
    scaleBp: number; textColor: string; disabled: boolean;
  };
}

async function createTheme(server: TestServer, input: Partial<typeof WARM> = {}) {
  const response = await request(server, '/api/admin/bubble-themes', {
    method: 'POST', cookie: server.adminCookie, body: { ...WARM, ...input },
  });
  expect(response.status).toBe(201);
  return (await response.json() as ThemeBody).theme;
}

describe('bubble theme HTTP API', () => {
  it('requires a session for the catalog and administrator rights for management', async () => {
    const server = await startServer();
    expect((await request(server, '/api/bubble-themes')).status).toBe(401);
    expect((await request(server, '/api/bubble-themes', { cookie: server.userCookie })).status).toBe(200);
    for (const [method, path] of [['GET', '/api/admin/bubble-themes'], ['POST', '/api/admin/bubble-themes']] as const) {
      expect((await request(server, path, { method, body: method === 'POST' ? {} : undefined })).status).toBe(401);
      expect((await request(server, path, { method, cookie: server.userCookie, body: method === 'POST' ? {} : undefined })).status).toBe(403);
    }
  });

  it('uploads layouts, rejects impossible slices, and serves the catalog with parsed dimensions', async () => {
    const server = await startServer();
    const theme = await createTheme(server);
    expect(theme).toMatchObject({
      name: '暖白', width: 325, height: 150, slice: WARM.slice, scaleBp: 620, textColor: '#1f2933', disabled: false,
    });
    expect(theme.url).toMatch(/^\/api\/bubble-themes\/[^/]+\/[0-9a-f]{16}\.png$/);

    const impossible = await request(server, '/api/admin/bubble-themes', {
      method: 'POST', cookie: server.adminCookie,
      body: { ...WARM, name: '越界', slice: { top: 0, right: 200, bottom: 0, left: 200 } },
    });
    expect(impossible.status).toBe(400);
    expect(await impossible.json()).toMatchObject({ error: { code: 'invalid-bubble-theme' } });

    const oversized = await request(server, '/api/admin/bubble-themes', {
      method: 'POST', cookie: server.adminCookie, body: { ...WARM, name: '越界缩放', scaleBp: 2_147_483_648 },
    });
    expect(oversized.status).toBe(400);
    expect(await oversized.json()).toMatchObject({ error: { code: 'invalid-request' } });

    const catalog = await request(server, '/api/bubble-themes', { cookie: server.userCookie });
    expect(await catalog.json()).toMatchObject({ themes: [{ id: theme.id, width: 325, height: 150 }] });
  });

  it('updates layout, replaces images with new versions and disables entries', async () => {
    const server = await startServer();
    const theme = await createTheme(server);

    const updated = await request(server, `/api/admin/bubble-themes/${theme.id}`, {
      method: 'PATCH', cookie: server.adminCookie, body: { scaleBp: 700, textColor: '#ABCDEF' },
    });
    expect(await updated.json()).toMatchObject({ theme: { scaleBp: 700, textColor: '#abcdef' } });

    const replaced = await request(server, `/api/admin/bubble-themes/${theme.id}/image`, {
      method: 'PUT', cookie: server.adminCookie, body: { image: png(640, 200) },
    });
    const next = (await replaced.json() as ThemeBody).theme;
    expect(next).toMatchObject({ width: 640, height: 200 });
    expect(next.url).not.toBe(theme.url);

    const disabled = await request(server, `/api/admin/bubble-themes/${theme.id}`, {
      method: 'PATCH', cookie: server.adminCookie, body: { disabled: true },
    });
    expect(await disabled.json()).toMatchObject({ theme: { disabled: true } });
    expect((await request(server, '/api/admin/bubble-themes', { cookie: server.adminCookie }).then((r) => r.json())))
      .toMatchObject({ themes: [{ id: theme.id, disabled: true }] });
    expect((await request(server, '/api/bubble-themes', { cookie: server.userCookie }).then((r) => r.json())))
      .toMatchObject({ themes: [{ id: theme.id, disabled: true }] });
  });

  it('selects only enabled themes and clears the reference when the theme is deleted', async () => {
    const server = await startServer();
    const theme = await createTheme(server);
    const select = (body: unknown) => request(server, '/api/accounts/me/bubble-theme', {
      method: 'PATCH', cookie: server.userCookie, body,
    });

    const selected = await select({ bubbleThemeId: theme.id });
    expect(selected.status).toBe(200);
    expect(await selected.json()).toMatchObject({ bubbleThemeId: theme.id });
    expect(await request(server, '/api/auth/me', { cookie: server.userCookie }).then((r) => r.json()))
      .toMatchObject({ bubbleThemeId: theme.id });

    expect((await select({ bubbleThemeId: 'missing-theme' })).status).toBe(404);
    await request(server, `/api/admin/bubble-themes/${theme.id}`, {
      method: 'PATCH', cookie: server.adminCookie, body: { disabled: true },
    });
    const disabled = await select({ bubbleThemeId: theme.id });
    expect(disabled.status).toBe(409);
    expect(await disabled.json()).toMatchObject({ error: { code: 'bubble-theme-disabled' } });

    await request(server, `/api/admin/bubble-themes/${theme.id}`, { method: 'DELETE', cookie: server.adminCookie });
    expect(await request(server, '/api/auth/me', { cookie: server.userCookie }).then((r) => r.json()))
      .toMatchObject({ bubbleThemeId: null });
    expect((await select({ bubbleThemeId: null })).status).toBe(200);
    expect((await request(server, '/api/bubble-themes', { cookie: server.userCookie }).then((r) => r.json())))
      .toEqual({ themes: [] });
  });

  it('serves versioned images with immutable caching and 304 on matching ETag', async () => {
    const server = await startServer();
    const theme = await createTheme(server);
    const image = await request(server, theme.url, { cookie: server.userCookie });
    expect(image.status).toBe(200);
    expect(image.headers.get('content-type')).toBe('image/png');
    expect(image.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');

    const etag = image.headers.get('etag')!;
    const cached = await request(server, theme.url, { cookie: server.userCookie, headers: { 'if-none-match': etag } });
    expect(cached.status).toBe(304);

    const stale = theme.url.replace(/[0-9a-f]{16}/, 'ffffffffffffffff');
    const fallback = await request(server, stale, { cookie: server.userCookie });
    expect(fallback.status).toBe(200);
    expect(fallback.headers.get('cache-control')).toBe('no-store');

    await request(server, `/api/admin/bubble-themes/${theme.id}`, { method: 'DELETE', cookie: server.adminCookie });
    expect((await request(server, theme.url, { cookie: server.userCookie })).status).toBe(404);
  });

  it('applies the avatar body limit to theme uploads', async () => {
    const server = await startServer({ avatarBodyLimitBytes: 64 * 1024 });
    const large = `data:image/png;base64,${Buffer.concat([Buffer.from(png(325, 150).split(',')[1]!, 'base64'), Buffer.alloc(100 * 1024)]).toString('base64')}`;
    const rejected = await request(server, '/api/admin/bubble-themes', {
      method: 'POST', cookie: server.adminCookie, body: { ...WARM, image: large },
    });
    expect(rejected.status).toBe(413);
  });
});
