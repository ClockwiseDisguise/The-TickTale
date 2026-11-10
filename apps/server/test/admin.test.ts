import { afterEach, describe, expect, it } from 'vitest';
import { captchaInput, createTestServer, PASSWORD, ROOM_KEY } from './server-fixture.js';

type TestServer = Awaited<ReturnType<typeof createTestServer>>;

const running: TestServer[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map(async (server) => { await server.shutdown(); }));
});

async function startServer(): Promise<TestServer> {
  const server = await createTestServer();
  running.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('test server did not expose a TCP port');
  Object.defineProperty(server, 'base', { value: `http://127.0.0.1:${address.port}` });
  return server;
}

function base(server: TestServer): string { return (server as unknown as { base: string }).base; }

function sessionCookie(response: Response): string {
  const setCookie = response.headers.getSetCookie()[0];
  if (!setCookie) throw new Error('response did not set a session cookie');
  return setCookie.split(';')[0]!;
}

async function login(server: TestServer, username: string): Promise<string> {
  const response = await attemptLogin(server, username, PASSWORD);
  expect(response.status).toBe(200);
  return sessionCookie(response);
}

function attemptLogin(server: TestServer, username: string, password: string): Promise<Response> {
  return fetch(`${base(server)}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password, ...captchaInput(server) }),
  });
}

async function promote(server: TestServer, username: string): Promise<void> {
  await server.services.administration.setRoleByUsername(username, 'admin');
}

function request(server: TestServer, path: string, options: { method?: string; cookie?: string; body?: unknown } = {}) {
  return fetch(`${base(server)}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(options.cookie ? { cookie: options.cookie } : {}),
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

interface AccountRow {
  id: string; username: string; email: string; displayName: string;
  role: string; status: string; passwordHash?: string;
}
interface AccountPage { accounts: AccountRow[]; total: number }
interface RoomRow {
  id: string; status: string; memberCount: number; occupiedSeats: number;
  hasActiveGame: boolean; hostDisplayName: string | null; keyHash?: string;
}
interface RoomPage { rooms: RoomRow[]; total: number }
interface InvitationRow {
  id: string; code: string; kind: string; maxUses: number | null; usedCount: number;
  expiresAt: number | null; createdBy: string; createdAt: number; revokedAt: number | null;
}
interface InvitationPage { invitations: InvitationRow[]; total: number }
interface ErrorBody { error: { code: string } }

async function accountId(server: TestServer, username: string): Promise<string> {
  const page = await server.services.administration.list({ query: username });
  const account = page.accounts.find((candidate) => candidate.username === username);
  if (!account) throw new Error(`account ${username} is missing`);
  return account.id;
}

describe('admin HTTP API', () => {
  it('requires an authenticated administrator', async () => {
    const server = await startServer();
    expect((await request(server, '/api/admin/accounts')).status).toBe(401);

    const user = await login(server, 'traveler');
    const forbidden = await request(server, '/api/admin/accounts', { cookie: user });
    expect(forbidden.status).toBe(403);
    expect(((await forbidden.json()) as ErrorBody).error.code).toBe('forbidden');

    await promote(server, 'traveler');
    const allowed = await request(server, '/api/admin/accounts', { cookie: user });
    expect(allowed.status).toBe(200);
    // 角色变更在下一次请求即生效，不需要重新登录。
    const page = await allowed.json() as AccountPage;
    expect(page.accounts.find((account) => account.username === 'traveler')?.role).toBe('admin');
  });

  it('lists accounts with filters and never exposes the password hash', async () => {
    const server = await startServer();
    await promote(server, 'traveler');
    const cookie = await login(server, 'traveler');

    const page = await request(server, '/api/admin/accounts?limit=5&offset=1', { cookie }).then(async (response) => {
      expect(response.status).toBe(200);
      return await response.json() as AccountPage;
    });
    expect(page.total).toBeGreaterThan(5);
    expect(page.accounts).toHaveLength(5);
    for (const account of page.accounts) expect(account).not.toHaveProperty('passwordHash');

    const filtered = await request(server, '/api/admin/accounts?query=PLAYER1', { cookie })
      .then(async (response) => await response.json() as AccountPage);
    expect(filtered.accounts.map((account) => account.username)).toEqual(['player1']);

    const invalid = await request(server, '/api/admin/accounts?limit=101', { cookie });
    expect(invalid.status).toBe(400);
    const forged = await request(server, '/api/admin/accounts?actorId=player1', { cookie });
    expect(forged.status).toBe(400);
  });

  it('disables and re-enables a target account through the API', async () => {
    const server = await startServer();
    await promote(server, 'traveler');
    const admin = await login(server, 'traveler');
    const target = await login(server, 'player1');
    const targetId = await accountId(server, 'player1');

    const disabled = await request(server, `/api/admin/accounts/${targetId}/status`, {
      method: 'PATCH', cookie: admin, body: { status: 'disabled' },
    });
    expect(disabled.status).toBe(200);
    expect((await disabled.json() as { account: AccountRow }).account.status).toBe('disabled');
    expect((await request(server, '/api/auth/me', { cookie: target })).status).toBe(401);
    const denied = await fetch(`${base(server)}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'player1', password: PASSWORD, ...captchaInput(server) }),
    });
    expect(denied.status).toBe(401);

    const enabled = await request(server, `/api/admin/accounts/${targetId}/status`, {
      method: 'PATCH', cookie: admin, body: { status: 'active' },
    });
    expect(enabled.status).toBe(200);
    expect((await enabled.json() as { account: AccountRow }).account.status).toBe('active');
    await login(server, 'player1');

    const repeated = await request(server, `/api/admin/accounts/${targetId}/status`, {
      method: 'PATCH', cookie: admin, body: { status: 'active' },
    });
    expect(repeated.status).toBe(200);
    const missing = await request(server, '/api/admin/accounts/missing/status', {
      method: 'PATCH', cookie: admin, body: { status: 'active' },
    });
    expect(missing.status).toBe(404);
  });

  it('lets an administrator change an account email', async () => {
    const server = await startServer();
    await promote(server, 'traveler');
    const admin = await login(server, 'traveler');
    const targetId = await accountId(server, 'player1');

    const updated = await request(server, `/api/admin/accounts/${targetId}/email`, {
      method: 'PATCH', cookie: admin, body: { email: '  Player.One@QQ.com ' },
    });
    expect(updated.status).toBe(200);
    expect((await updated.json() as { account: AccountRow }).account.email).toBe('player.one@qq.com');
    expect((await server.services.administration.list({ query: 'player.one@' })).accounts.map((account) => account.username))
      .toEqual(['player1']);
    // 邮箱不参与登录，用户名凭据保持可用。
    await login(server, 'player1');

    const taken = await request(server, `/api/admin/accounts/${targetId}/email`, {
      method: 'PATCH', cookie: admin, body: { email: 'traveler@qq.com' },
    });
    expect(taken.status).toBe(409);
    expect((await taken.json() as ErrorBody).error.code).toBe('email-taken');

    const invalid = await request(server, `/api/admin/accounts/${targetId}/email`, {
      method: 'PATCH', cookie: admin, body: { email: 'player1@unknown.example' },
    });
    expect(invalid.status).toBe(400);
    expect((await invalid.json() as ErrorBody).error.code).toBe('invalid-email');

    const missing = await request(server, '/api/admin/accounts/missing/email', {
      method: 'PATCH', cookie: admin, body: { email: 'nobody@qq.com' },
    });
    expect(missing.status).toBe(404);
  });

  it('lets an administrator reset a password and keeps the account status', async () => {
    const server = await startServer();
    await promote(server, 'traveler');
    const admin = await login(server, 'traveler');
    const targetId = await accountId(server, 'player1');
    const newPassword = 'AnotherHorseBatteryStaple2';
    const playerSession = await login(server, 'player1');
    expect((await request(server, '/api/auth/me', { cookie: playerSession })).status).toBe(200);

    const reset = await request(server, `/api/admin/accounts/${targetId}/reset-password`, {
      method: 'POST', cookie: admin, body: { password: newPassword },
    });
    expect(reset.status).toBe(200);
    const account = (await reset.json() as { account: AccountRow }).account;
    expect(account).toMatchObject({ id: targetId, status: 'active' });
    expect(account).not.toHaveProperty('passwordHash');

    expect((await request(server, '/api/auth/me', { cookie: playerSession })).status).toBe(401);
    expect((await attemptLogin(server, 'player1', PASSWORD)).status).toBe(401);
    expect((await attemptLogin(server, 'player1', newPassword)).status).toBe(200);

    const weak = await request(server, `/api/admin/accounts/${targetId}/reset-password`, {
      method: 'POST', cookie: admin, body: { password: 'short' },
    });
    expect(weak.status).toBe(400);
    expect((await weak.json() as ErrorBody).error.code).toBe('invalid-password');

    const missing = await request(server, '/api/admin/accounts/missing/reset-password', {
      method: 'POST', cookie: admin, body: { password: newPassword },
    });
    expect(missing.status).toBe(404);
  });

  it('refuses to reset another administrator password but allows resetting its own', async () => {
    const server = await startServer();
    await promote(server, 'traveler');
    await promote(server, 'player1');
    const admin = await login(server, 'traveler');
    const targetId = await accountId(server, 'player1');
    const adminId = await accountId(server, 'traveler');

    const forbidden = await request(server, `/api/admin/accounts/${targetId}/reset-password`, {
      method: 'POST', cookie: admin, body: { password: 'AnotherHorseBatteryStaple2' },
    });
    expect(forbidden.status).toBe(403);
    expect((await forbidden.json() as ErrorBody).error.code).toBe('forbidden');
    expect((await attemptLogin(server, 'player1', PASSWORD)).status).toBe(200);

    const own = await request(server, `/api/admin/accounts/${adminId}/reset-password`, {
      method: 'POST', cookie: admin, body: { password: 'SelfResetPassword123' },
    });
    expect(own.status).toBe(200);
    // 重置自己的密码同样撤销全部会话，需要重新登录。
    expect((await request(server, '/api/auth/me', { cookie: admin })).status).toBe(401);
  });

  it('refuses to change another administrator email but allows changing its own', async () => {
    const server = await startServer();
    await promote(server, 'traveler');
    await promote(server, 'player1');
    const admin = await login(server, 'traveler');
    const targetId = await accountId(server, 'player1');
    const adminId = await accountId(server, 'traveler');

    const forbidden = await request(server, `/api/admin/accounts/${targetId}/email`, {
      method: 'PATCH', cookie: admin, body: { email: 'other.admin@qq.com' },
    });
    expect(forbidden.status).toBe(403);
    expect((await forbidden.json() as ErrorBody).error.code).toBe('forbidden');

    const own = await request(server, `/api/admin/accounts/${adminId}/email`, {
      method: 'PATCH', cookie: admin, body: { email: 'self.admin@qq.com' },
    });
    expect(own.status).toBe(200);
    expect((await own.json() as { account: AccountRow }).account.email).toBe('self.admin@qq.com');
  });

  it('refuses to let an administrator disable themselves', async () => {
    const server = await startServer();
    await promote(server, 'traveler');
    const admin = await login(server, 'traveler');
    const adminId = await accountId(server, 'traveler');
    const response = await request(server, `/api/admin/accounts/${adminId}/status`, {
      method: 'PATCH', cookie: admin, body: { status: 'disabled' },
    });
    expect(response.status).toBe(403);
    expect((await response.json() as ErrorBody).error.code).toBe('forbidden');
    expect((await server.services.administration.list({ query: 'traveler' })).accounts[0]?.status).toBe('active');
  });

  it('refuses to let an administrator disable another administrator', async () => {
    const server = await startServer();
    await promote(server, 'traveler');
    await promote(server, 'player1');
    const admin = await login(server, 'traveler');
    const targetId = await accountId(server, 'player1');
    const response = await request(server, `/api/admin/accounts/${targetId}/status`, {
      method: 'PATCH', cookie: admin, body: { status: 'disabled' },
    });
    expect(response.status).toBe(403);
    expect((await response.json() as ErrorBody).error.code).toBe('forbidden');
    expect((await server.services.administration.list({ query: 'player1' })).accounts[0]?.status).toBe('active');
  });

  it('lists all rooms and force-closes them by deleting the records', async () => {
    const server = await startServer();
    await promote(server, 'traveler');
    const admin = await login(server, 'traveler');
    const host = await login(server, 'player1');
    const created = await request(server, '/api/rooms', {
      method: 'POST', cookie: host, body: { title: '后台房间', roomKey: ROOM_KEY },
    });
    expect(created.status).toBe(201);
    const roomId = ((await created.json()) as { id: string }).id;

    const listing = await request(server, '/api/admin/rooms?status=lobby', { cookie: admin });
    expect(listing.status).toBe(200);
    const page = await listing.json() as RoomPage;
    expect(page.rooms.some((room) => room.id === roomId)).toBe(true);
    for (const room of page.rooms) {
      expect(room).not.toHaveProperty('keyHash');
      expect(room).not.toHaveProperty('members');
    }

    const closed = await request(server, `/api/admin/rooms/${roomId}/close`, { method: 'POST', cookie: admin });
    expect(closed.status).toBe(200);
    const closedRoom = (await closed.json() as { room: RoomRow }).room;
    expect(closedRoom).toMatchObject({ id: roomId, status: 'closed', memberCount: 0, occupiedSeats: 0, hasActiveGame: false });
    const gone = await request(server, '/api/rooms/' + roomId, { cookie: host });
    expect(gone.status).toBe(404);
    expect((await gone.json() as ErrorBody).error.code).toBe('room-not-found');

    const repeated = await request(server, `/api/admin/rooms/${roomId}/close`, { method: 'POST', cookie: admin });
    expect(repeated.status).toBe(404);
    expect((await repeated.json() as ErrorBody).error.code).toBe('room-not-found');
    const missing = await request(server, '/api/admin/rooms/999999/close', { method: 'POST', cookie: admin });
    expect(missing.status).toBe(404);
  });

  it('creates, lists and revokes registration invitation codes', async () => {
    const server = await startServer();
    await promote(server, 'traveler');
    const admin = await login(server, 'traveler');

    const created = await request(server, '/api/admin/invitations', {
      method: 'POST', cookie: admin, body: { kind: 'usage', maxUses: 3 },
    });
    expect(created.status).toBe(201);
    const invitation = (await created.json() as { invitation: InvitationRow }).invitation;
    expect(invitation).toMatchObject({
      kind: 'usage', maxUses: 3, usedCount: 0, expiresAt: null, revokedAt: null, createdBy: await accountId(server, 'traveler'),
    });
    expect(invitation.code).toMatch(/^[A-HJ-NP-Z2-9]{10}$/);

    const permanent = await request(server, '/api/admin/invitations', {
      method: 'POST', cookie: admin, body: { kind: 'permanent' },
    });
    expect(permanent.status).toBe(201);
    const timed = await request(server, '/api/admin/invitations', {
      method: 'POST', cookie: admin, body: { kind: 'time', expiresAt: Date.now() + 60_000 },
    });
    expect(timed.status).toBe(201);

    const listing = await request(server, '/api/admin/invitations?offset=0&limit=10', { cookie: admin });
    expect(listing.status).toBe(200);
    const page = await listing.json() as InvitationPage;
    expect(page.total).toBe(3);
    expect(page.invitations.map((row) => row.id)).toContain(invitation.id);

    const revoked = await request(server, `/api/admin/invitations/${invitation.id}/revoke`, {
      method: 'POST', cookie: admin,
    });
    expect(revoked.status).toBe(200);
    expect((await revoked.json() as { invitation: InvitationRow }).invitation.revokedAt).toBeTypeOf('number');

    const missing = await request(server, '/api/admin/invitations/missing/revoke', {
      method: 'POST', cookie: admin,
    });
    expect(missing.status).toBe(404);
    expect((await missing.json() as ErrorBody).error.code).toBe('invitation-not-found');

    const invalidUsage = await request(server, '/api/admin/invitations', {
      method: 'POST', cookie: admin, body: { kind: 'usage' },
    });
    expect(invalidUsage.status).toBe(400);
    expect((await invalidUsage.json() as ErrorBody).error.code).toBe('invalid-invitation-config');
    const pastTime = await request(server, '/api/admin/invitations', {
      method: 'POST', cookie: admin, body: { kind: 'time', expiresAt: 1_000 },
    });
    expect(pastTime.status).toBe(400);

    const user = await login(server, 'player1');
    expect((await request(server, '/api/admin/invitations', { cookie: user })).status).toBe(403);
    expect((await request(server, '/api/admin/invitations', { method: 'POST', cookie: user, body: { kind: 'permanent' } })).status).toBe(403);
  });

  it('stops accepting admin requests after the role is revoked', async () => {
    const server = await startServer();
    await promote(server, 'traveler');
    const cookie = await login(server, 'traveler');
    expect((await request(server, '/api/admin/accounts', { cookie })).status).toBe(200);

    await server.services.administration.setRoleByUsername('traveler', 'user');
    expect((await request(server, '/api/admin/accounts', { cookie })).status).toBe(403);
  });
});
