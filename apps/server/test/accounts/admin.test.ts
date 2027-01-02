import { afterEach, describe, expect, it } from 'vitest';
import { adminGameRecordDetailSchema, adminGameRecordListSchema, adminGuestUsageResponseSchema, adminNetworksResponseSchema, gameRecordEventsSchema, PROTOCOL_VERSION, type SimulationResponse } from '@ticktale/protocol';
import { captchaInput, createTestServer, PASSWORD, ROOM_KEY } from '../support/server-fixture.js';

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
  return server;
}

function base(server: TestServer): string {
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('test server did not expose a TCP port');
  return 'http://127.0.0.1:' + address.port;
}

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

async function startAdminServer(alsoPromote?: string) {
  const server = await startServer();
  await promote(server, 'traveler');
  if (alsoPromote) await promote(server, alsoPromote);
  return { server, admin: await login(server, 'traveler') };
}

function request(server: TestServer, path: string, options: { method?: string; cookie?: string; body?: unknown; ip?: string } = {}) {
  return fetch(`${base(server)}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(options.cookie ? { cookie: options.cookie } : {}),
      ...(options.ip ? { 'x-real-ip': options.ip } : {}),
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
interface AiPresetRow {
  id: string; name: string; baseUrl: string; docsUrl?: string; revision: number; createdAt: number;
  updatedAt: number; disabledAt: number | null;
}
interface ErrorBody { error: { code: string } }

async function accountId(server: TestServer, username: string): Promise<string> {
  const page = await server.services.administration.list({ query: username });
  const account = page.accounts.find((candidate) => candidate.username === username);
  if (!account) throw new Error(`account ${username} is missing`);
  return account.id;
}

describe('admin HTTP API', () => {
  it('逐桌追溯线下说书，从失败、发牌到处决结算，重新准备后仍能按编号查到原局', async () => {
    const { server, admin } = await startAdminServer();
    const post = (path: string, body: unknown, cookie?: string) => request(server, '/api/guest-storyteller' + path,
      { method: 'POST', body, cookie });
    const opened = await post('', { mode: 'live-storytelling' });
    const token = sessionCookie(opened);
    const first = ((await opened.json()) as SimulationResponse).state!;
    const path = '/' + first.id;
    const roomId = first.snapshot.room.id;
    function envelope(type: string, payload: object, seat?: number) {
      return { ...(seat ? { type: 'act', seat } : { type: 'request', actorId: first.hostId }),
        request: { version: PROTOCOL_VERSION, kind: 'request', requestId: crypto.randomUUID(), type, payload: { roomId, ...payload } } };
    }
    const op = async (body: unknown) => {
      const response = await post(path, body, token);
      const data = await response.json() as SimulationResponse;
      expect(response.status, JSON.stringify(data).slice(-200)).toBe(200);
      return data.state!.snapshot.game;
    };
    const command = (type: string) => op(envelope('game.command', { command: { type } }));
    const readGuests = async () => adminGuestUsageResponseSchema.parse(
      await (await request(server, '/api/admin/usage/guests', { cookie: admin })).json());
    const games = async (query: string) => adminGameRecordListSchema.parse(
      await (await request(server, '/api/admin/games?identity=with-guests&period=today&' + query, { cookie: admin })).json());
    expect((await post(path, envelope('game.start', {}), token)).ok).toBe(false);
    const attempt = await readGuests();
    expect(attempt.visitors.items[0]).toMatchObject({ gameId: null, lastActionAt: null });
    expect(attempt.guests['live-storytelling'].starts).toBe(0);
    const code = attempt.visitors.items[0]!.code;
    const roles = ['slayer', 'soldier', 'mayor', 'poisoner', 'imp'];
    const deal = envelope('game.start', { configuration: {
      seatCount: 5, script: { id: 'tb', name: '测试剧本', roles: [...roles, 'chef', 'empath', 'washerwoman'], minPlayers: 5, maxPlayers: 15 },
      times: { night: 15, chat: 60, nomination: 10, debate: 15, vote: 5 },
      rolePresets: roles.map((role, i) => ({ seat: i + 1, role })),
    } });
    const gameId = (await op(deal))!.id;
    const started = await readGuests();
    await op(deal);
    await op({ type: 'reveal', seat: 3 });
    const afterRead = await readGuests();
    expect(started.visitors.items[0]?.lastActionAt).toEqual(expect.any(Number));
    expect(afterRead.visitors).toEqual(started.visitors);
    const report = async () => adminGameRecordDetailSchema.parse(await (await request(server, '/api/admin/games/' + gameId, { cookie: admin })).json());
    await op({ type: 'snapshot' });
    expect(await report()).toMatchObject({ activity: { bins: {}, lastAt: null }, depth: { day: 0, nominations: 0 } });
    expect(afterRead.visitors.items[0]).not.toHaveProperty('lastAction');
    const night = await command('enterNight');
    await op(envelope('decision.answer', { decisionId: night!.decisions[0]!.id, answer: [2] }));
    await command('enterDay');
    await command('nominations');
    const dusk = await command('endNominations');
    if (dusk?.dayStage === 'execution') await command('execute');
    const secondNight = await command('enterNight');
    const inProgress = await (await request(server, '/api/admin/games/' + gameId, { cookie: admin })).json();
    expect(inProgress).toMatchObject({ progress: '第 2 夜', status: 'running' });
    const imp = await op(envelope('decision.answer', { decisionId: secondNight!.decisions[0]!.id, answer: [3] }));
    await op(envelope('decision.answer', { decisionId: imp!.decisions[0]!.id, answer: [2] }));
    await command('enterDay');
    await command('nominations');
    await op(envelope('game.command', { command: { type: 'nominate', nominee: 5 } }, 1));
    const voteId = (await command('startVote'))!.voting!.id;
    const badBatch = await post(path, { type: 'finishVote', voteId, expectedCursor: 0, changes: [
      { seat: 1, votes: 1, useDeadVote: false }, { seat: 5, votes: 2, useDeadVote: false },
    ] }, token);
    expect(badBatch.ok).toBe(false);
    expect((await games('query=' + code)).items).toMatchObject([{ gameId, status: 'running' }]);
    await op({ type: 'finishVote', voteId, expectedCursor: 0,
      changes: [1, 2, 3, 4].map(seat => ({ seat, votes: 1, useDeadVote: false })) });
    await command('endNominations');
    expect((await command('execute'))?.verdict?.winner).toBe('good');
    const settled = await (await request(server, '/api/admin/usage/guests', { cookie: admin })).json();
    expect(settled).toMatchObject({ visitors: { items: [{ phase: '第 2 天', status: 'finished' }] } });
    await op({ type: 'restart' });
    expect((await games('query=' + code + '&status=finished')).items).toMatchObject([{ gameId, winner: 'good' }]);
    const archive = '/api/admin/games/' + gameId;
    const detail = adminGameRecordDetailSchema.parse(await (await request(server, archive, { cookie: admin })).json());
    expect(detail).toMatchObject({ status: 'finished', winner: 'good', progress: '第 2 天', guest: { codes: [code] } });
    expect(detail).toMatchObject({ depth: { day: 2, nominations: 1, executions: 1 }, activity: { lastAt: expect.any(Number) } });
    expect(Object.values((await report()).activity!.bins).length).toBeGreaterThan(0);
    expect(detail.participants).toHaveLength(6);
    expect(detail.participants[4]).toMatchObject({ seat: 5, role: 'imp', alive: false });
    const log = gameRecordEventsSchema.parse(await (await request(server, archive + '/events?limit=200', { cookie: admin })).json());
    const journal = log.items.flatMap(({ payload }) => payload.kind === 'journal' ? [payload.entry] : []);
    expect(journal.filter(row => row.event.type === 'vote.settled')).toMatchObject([{ event: { votes: 4, nominee: 5 } }]);
    expect(journal.filter(row => row.event.type === 'vote.cast')).toHaveLength(1);
    expect(journal.filter(row => row.event.type === 'choice.made' && row.day === 0)).toMatchObject([
      { phase: 'night', event: { chooserSeat: 4, selection: { seats: [2] } } },
    ]);
    expect(journal.filter(row => row.event.type === 'execution.resolved')).toMatchObject([{ day: 2, event: { seat: 5 } }]);
    expect(journal.filter(row => row.event.type === 'game.ended')).toHaveLength(1);
    const stats = await (await request(server, '/api/admin/usage/guests?period=today', { cookie: admin })).json();
    expect(stats).toMatchObject({ guests: { 'live-storytelling': { starts: 1, finished: 1, running: 0, interrupted: 0 } },
      visitors: { items: [{ code, gameId, status: 'finished' }] } });
  }, 30_000);

  it('按使用方式统计游客和账号，重连不重复建档，游客复盘仅供管理端查询', async () => {
    const server = await startServer();
    const path = '/api/admin/usage';
    const guestPath = path + '/guests';
    const networks = path + '/networks';
    const cookie = await login(server, 'traveler');
    expect((await request(server, path)).status).toBe(401);
    expect((await request(server, path, { cookie })).status).toBe(403);
    expect((await request(server, guestPath, { cookie })).status).toBe(403);
    expect((await request(server, networks, { cookie })).status).toBe(403);
    expect((await request(server, networks)).status).toBe(401);
    expect((await request(server, '/api/games?period=week', { cookie })).status).toBe(400);
    const post = (url: string, body: unknown, cookie?: string) => request(server, url, { method: 'POST', body, cookie, ip: '203.0.113.9' });
    const online = sessionCookie(await post('/api/auth/guest', { displayName: '联机游客' }));
    await post('/api/auth/guest', { displayName: '联机游客' }, online);
    await request(server, '/api/auth/me', { cookie: online, ip: '203.0.113.10' });
    const room = await (await post('/api/rooms', { title: '周末联机', roomKey: ROOM_KEY }, online)).json() as RoomRow;
    const mode = { mode: 'live-storytelling' };
    const guest = await post('/api/guest-storyteller', mode);
    const token = sessionCookie(guest);
    const temporary = (await guest.json() as SimulationResponse).state!;
    await post('/api/guest-storyteller', mode, token);
    const personal = (await (await post('/api/single-player', mode, cookie)).json() as SimulationResponse).state!;
    const roles = ['slayer', 'soldier', 'mayor', 'poisoner', 'imp'];
    for (const [state, prefix, auth] of [[temporary, '/api/guest-storyteller', token], [personal, '/api/single-player', cookie]] as const) {
      const response = await post(prefix + '/' + state.id, { type: 'request', actorId: state.hostId, request: {
        version: PROTOCOL_VERSION, kind: 'request', requestId: crypto.randomUUID(), type: 'game.start',
        payload: { roomId: state.snapshot.room.id, configuration: {
          seatCount: 5, script: { id: 'test', name: '周末桌', roles, minPlayers: 5, maxPlayers: 15 },
          times: { night: 15, chat: 60, nomination: 10, debate: 15, vote: 5 },
          rolePresets: roles.map((role, i) => ({ seat: i + 1, role })),
        } },
      } }, auth);
      expect(response.status).toBe(200);
      await post(prefix + '/' + state.id, { type: 'snapshot' }, auth);
    }
    await promote(server, 'traveler');
    const usage = await request(server, path + '?query=TRAVEL', { cookie });
    expect(usage.status).toBe(200);
    const data = await usage.json();
    expect(data).toMatchObject({
      roomGuestSessions: 1, guestStories: [{ seatCount: 5, phase: '待入夜' }],
      days: expect.arrayContaining([expect.objectContaining({
        guestSessions: 1, guestRooms: 1, guestStories: 1, guestDeals: 1, accountDeals: 1,
      })]),
      saves: { owners: 1, total: 1, items: [{ username: 'traveler', scriptName: '周末桌', phase: '待入夜', gameId: expect.any(String) }] },
    });
    expect(JSON.stringify(data)).not.toMatch(/password|email|seed|steps|rolePresets|players|cookie|token|@qq|127\.0\.0\.1/i);
    expect(JSON.stringify(data)).not.toContain(temporary.hostId);
    expect(JSON.stringify(data)).not.toContain(temporary.id);
    const visits = adminGuestUsageResponseSchema.parse(await (await request(server, guestPath + '?mode=live-storytelling&period=month', { cookie })).json());
    expect(visits.guests).toMatchObject({ room: { operated: 1, sessions: 1 }, 'live-storytelling': { operated: 1, sessions: 1 } });
    expect(JSON.stringify(visits)).not.toContain('"requests"');
    expect(JSON.stringify(visits)).not.toMatch(/saves|accountVisits|accountDeals|password|email|seed|steps|rolePresets|players|cookie|token|@qq|127\.0\.0\.1/i);
    expect(visits.days).toHaveLength(30);
    expect(visits.visitors).toMatchObject({ total: 1, items: [{ seatCount: 5, gameId: expect.any(String) }] });
    const { code, gameId } = visits.visitors.items[0]!;
    const grouped = async (query = '') => adminNetworksResponseSchema.parse(
      await (await request(server, networks + '?period=today' + query, { cookie })).json());
    const matches = await grouped();
    expect(matches).toMatchObject({ distinct: 1, guests: 2, accounts: 1, total: 3 });
    expect(await grouped('&limit=0')).toEqual({ ...matches, items: [] });
    expect(JSON.stringify(matches)).not.toMatch(/203\.0\.113|cookie|token|@qq|@simulation/);
    const byCode = await grouped('&subject=%23' + code);
    expect(byCode).toMatchObject({ total: 1, items: [{ masked: '203.0.*.*' }] });
    expect(await grouped('&network=' + byCode.items[0]!.network)).toEqual(matches);
    expect((await request(server, networks + '?network=203.0.113.9', { cookie })).status).toBe(400);
    expect((await request(server, networks + '?subject=%23A&subject=%23B', { cookie })).status).toBe(400);
    expect((await request(server, networks + '?subject=%23A&network=' + byCode.items[0]!.network, { cookie })).status).toBe(400);
    expect(await (await request(server, guestPath + '?mode=room&operated=true', { cookie })).json())
      .toMatchObject({ visitors: { total: 1 } });
    expect(visits.guests['live-storytelling']).toMatchObject({ active: 1, starts: 1, running: 1 });
    expect((await request(server, path + '/history', { cookie })).status).toBe(404);
    expect(JSON.stringify(visits)).not.toContain(temporary.hostId);
    const guestGame = '/api/admin/games/' + gameId;
    expect(await (await request(server, guestGame, { cookie })).json()).toMatchObject({
      source: 'live-storytelling', status: 'running', participants: expect.arrayContaining([expect.objectContaining({ seat: 5, role: 'imp' })]),
      guest: { codes: [code] }, scriptName: '周末桌', seatCount: 5,
    });
    expect((await request(server, '/api/games/' + gameId, { cookie })).status).toBe(404);
    expect((await request(server, guestGame + '/events', { cookie })).status).toBe(200);
    expect((await request(server, '/api/games/' + gameId + '/events', { cookie })).status).toBe(404);
    const page = async (suffix: string) => adminGameRecordListSchema.parse(
      await (await request(server, '/api/admin/games?limit=1' + suffix, { cookie })).json());
    const first = await page('');
    expect(await page('&identity=with-guests')).toMatchObject({ items: [{ gameId, guest: { identity: 'guest' } }], nextCursor: null });
    expect(await page('&identity=account')).toMatchObject({ items: [{ starterUsername: 'traveler', scriptName: '周末桌', seatCount: 5, progress: '待入夜' }], nextCursor: null });
    const second = await page('&afterAt=' + first.nextCursor!.at + '&afterGameId=' + first.nextCursor!.gameId);
    expect([first.items[0]!.gameId, second.items[0]!.gameId]).toContain(gameId);
    expect(second.items[0]!.gameId).not.toBe(first.items[0]!.gameId);
    expect(second.nextCursor).toBeNull();
    const games = await request(server, '/api/admin/games?source=live-storytelling&query=%40traveler', { cookie });
    expect(await games.json()).toMatchObject({ items: [{ source: 'live-storytelling', title: '线下说书',
      starterUsername: 'traveler', starterDisplayName: 'traveler' }] });
    const rooms = await request(server, '/api/admin/rooms?kind=guest&query=' + room.id, { cookie });
    expect(await rooms.json()).toMatchObject({ rooms: [{ id: room.id, guestCount: 1, aiCount: 0 }], total: 1 });
    expect((await request(server, path + '?limit=0', { cookie })).status).toBe(400);
    const center = '/api/admin/analytics?period=today&source=live-storytelling';
    expect((await request(server, center)).status).toBe(401);
    const summary = await request(server, center, { cookie });
    expect(summary.status).toBe(200);
    const result = await summary.json();
    expect(result).not.toHaveProperty('accountVisits');
    expect(result).toMatchObject({ total: 2, people: 2, guestPeople: 1, accountPeople: 1,
      identities: { guest: 1, account: 1, mixed: 0 }, roles: expect.arrayContaining([expect.objectContaining({ name: 'imp', total: 2 })]) });
    expect(JSON.stringify(result)).not.toContain(temporary.hostId);
    expect((await request(server, '/api/games?minDay=2', { cookie })).status).toBe(400);
    const dates = '&fromDate=' + visits.days[0]!.day + '&toDate=' + visits.days[0]!.day;
    expect(await (await request(server, guestPath + '?mode=live-storytelling' + dates, { cookie })).json()).toMatchObject({
      guests: { 'live-storytelling': { starts: 1 } }, days: [{ day: visits.days[0]!.day }] });
    const details = await request(server, '/api/admin/games?source=live-storytelling&dealt=true&role=imp' + dates, { cookie });
    expect(adminGameRecordListSchema.parse(await details.json()).items).toHaveLength(2);
    expect(await (await request(server, center + '&identity=guest', { cookie })).json()).toMatchObject({ total: 1 });
    expect((await request(server, center + '&fromDate=2026-02-30', { cookie })).status).toBe(400);
    await post('/api/guest-storyteller/' + temporary.id + '/end', {}, token);
    expect(await (await request(server, guestPath + '?mode=live-storytelling', { cookie })).json()).toMatchObject({
      visitors: { items: [{ code, gameId, status: 'interrupted' }] },
      guests: { 'live-storytelling': { interrupted: 1, active: 0 } },
    });
    expect(await (await request(server, guestGame, { cookie })).json()).toMatchObject({ status: 'interrupted' });
    expect(await (await request(server, path + '?query=unknown', { cookie })).json()).toMatchObject({
      guestStories: [], saves: { total: 0 }, days: expect.arrayContaining([expect.objectContaining({ guestStories: 1 })]),
    });
  }, 30_000);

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

  it('reports server metrics to administrators only', async () => {
    const server = await startServer();
    expect((await request(server, '/api/admin/status')).status).toBe(401);

    const user = await login(server, 'traveler');
    expect((await request(server, '/api/admin/status', { cookie: user })).status).toBe(403);

    await promote(server, 'traveler');
    const response = await request(server, '/api/admin/status', { cookie: user });
    expect(response.status).toBe(200);
    const { status } = await response.json() as { status: {
      startedAt: number; uptimeSeconds: number; nodeVersion: string; pid: number; storage: string;
      cpu: { cores: number; load1: number; load5: number; load15: number; processUserMs: number; processSystemMs: number; averagePercent: number };
      memory: { processRssBytes: number; heapUsedBytes: number; heapTotalBytes: number; externalBytes: number; systemTotalBytes: number; systemFreeBytes: number };
      disk: { totalBytes: number; freeBytes: number; availableBytes: number } | null;
      network: { interfaces: Array<{
        name: string; internal: boolean; up: boolean | null; mac: string | null;
        addresses: Array<{ family: string; address: string; cidr: string | null }>;
        receivedBytes: number | null; sentBytes: number | null;
        receiveErrors: number | null; transmitErrors: number | null;
      }> };
    } };
    expect(status.storage).toBe('memory');
    expect(status.uptimeSeconds).toBeGreaterThanOrEqual(0);
    expect(status.startedAt).toBeLessThanOrEqual(Date.now());
    expect(status.nodeVersion).toBe(process.version);
    expect(status.pid).toBe(process.pid);
    expect(status.cpu.cores).toBeGreaterThan(0);
    expect(status.cpu.load1).toBeGreaterThanOrEqual(0);
    expect(status.cpu.averagePercent).toBeGreaterThanOrEqual(0);
    expect(status.memory.processRssBytes).toBeGreaterThan(0);
    expect(status.memory.heapTotalBytes).toBeGreaterThan(0);
    expect(status.memory.systemTotalBytes).toBeGreaterThan(0);
    expect(status.memory.systemFreeBytes).toBeLessThanOrEqual(status.memory.systemTotalBytes);
    expect(status.disk).not.toBeNull();
    if (status.disk) {
      expect(status.disk.totalBytes).toBeGreaterThan(0);
      expect(status.disk.availableBytes).toBeLessThanOrEqual(status.disk.totalBytes);
      expect(status.disk.freeBytes).toBeGreaterThanOrEqual(status.disk.availableBytes);
    }
    expect(status.network.interfaces.length).toBeGreaterThan(0);
    expect(status.network.interfaces.some(iface => iface.internal)).toBe(true);
    for (const iface of status.network.interfaces) {
      expect(iface.name).not.toBe('');
      expect(iface.addresses.length).toBeLessThanOrEqual(16);
      if (iface.receivedBytes !== null) expect(iface.receivedBytes).toBeGreaterThanOrEqual(0);
      if (iface.sentBytes !== null) expect(iface.sentBytes).toBeGreaterThanOrEqual(0);
    }
    expect(JSON.stringify(status)).not.toContain('password');
  });

  it('lists accounts with filters and never exposes the password hash', async () => {
    const { server, admin: cookie } = await startAdminServer();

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

  it('停用期间静默的会话在重新启用后仍然失效', async () => {
    const { server, admin } = await startAdminServer();

    const a = await login(server, 'player1');
    const silent = await login(server, 'player1');
    const id = await accountId(server, 'player1');

    const set = (status: string) =>
      request(server, `/api/admin/accounts/${id}/status`, {
        method: 'PATCH',
        cookie: admin,
        body: { status },
      });

    const me = (cookie: string) =>
      request(server, '/api/auth/me', { cookie });

    expect((await set('disabled')).status).toBe(200);

    // 只访问第一个会话，第二个会话整个停用期间保持静默。
    expect((await me(a)).status).toBe(401);

    expect((await set('active')).status).toBe(200);

    for (const cookie of [silent, a]) {
      expect((await me(cookie)).status).toBe(401);
    }

    expect(
      (await me(await login(server, 'player1'))).status,
    ).toBe(200);
  });

  it('disables and re-enables a target account through the API', async () => {
    const { server, admin } = await startAdminServer();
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
    const { server, admin } = await startAdminServer();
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
    const { server, admin } = await startAdminServer();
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
    const { server, admin } = await startAdminServer('player1');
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
    const { server, admin } = await startAdminServer('player1');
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
    const { server, admin } = await startAdminServer();
    const adminId = await accountId(server, 'traveler');
    const response = await request(server, `/api/admin/accounts/${adminId}/status`, {
      method: 'PATCH', cookie: admin, body: { status: 'disabled' },
    });
    expect(response.status).toBe(403);
    expect((await response.json() as ErrorBody).error.code).toBe('forbidden');
    expect((await server.services.administration.list({ query: 'traveler' })).accounts[0]?.status).toBe('active');
  });

  it('refuses to let an administrator disable another administrator', async () => {
    const { server, admin } = await startAdminServer('player1');
    const targetId = await accountId(server, 'player1');
    const response = await request(server, `/api/admin/accounts/${targetId}/status`, {
      method: 'PATCH', cookie: admin, body: { status: 'disabled' },
    });
    expect(response.status).toBe(403);
    expect((await response.json() as ErrorBody).error.code).toBe('forbidden');
    expect((await server.services.administration.list({ query: 'player1' })).accounts[0]?.status).toBe('active');
  });

  it('lists all rooms and force-closes them by deleting the records', async () => {
    const { server, admin } = await startAdminServer();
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
    const { server, admin } = await startAdminServer();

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

  it('manages AI presets and exposes only active presets to accounts', async () => {
    const server = await startServer();
    expect((await request(server, '/api/admin/ai-presets')).status).toBe(401);

    await promote(server, 'traveler');
    const admin = await login(server, 'traveler');
    const created = await request(server, '/api/admin/ai-presets', {
      method: 'POST', cookie: admin, body: { name: '  Primary  ', baseUrl: 'https://api.example.com/v1' },
    });
    expect(created.status).toBe(201);
    const primary = (await created.json() as { preset: AiPresetRow }).preset;
    expect(primary).toMatchObject({
      name: 'Primary', baseUrl: 'https://api.example.com/v1', revision: 1,
      disabledAt: null,
    });

    // 管理员预设允许指向本机/内网服务，账号不能自行提交这类地址。
    const local = await request(server, '/api/admin/ai-presets', {
      method: 'POST', cookie: admin, body: { name: 'Local', baseUrl: 'http://127.0.0.1:11434/v1' },
    });
    expect(local.status).toBe(201);
    const localPreset = (await local.json() as { preset: AiPresetRow }).preset;

    const updated = await request(server, `/api/admin/ai-presets/${primary.id}`, {
      method: 'PATCH', cookie: admin, body: { name: 'Primary v2' },
    });
    expect(updated.status).toBe(200);
    expect((await updated.json() as { preset: AiPresetRow }).preset).toMatchObject({
      id: primary.id, name: 'Primary v2', baseUrl: 'https://api.example.com/v1', revision: 1,
    });

    const deleted = await request(server, `/api/admin/ai-presets/${localPreset.id}`, {
      method: 'DELETE', cookie: admin,
    });
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ ok: true });

    const listing = await request(server, '/api/admin/ai-presets', { cookie: admin });
    expect(listing.status).toBe(200);
    const presets = (await listing.json() as { presets: AiPresetRow[] }).presets;
    expect(presets.find((preset) => preset.id === primary.id))
      .toMatchObject({ name: 'Primary v2', disabledAt: null });
    // 删除是物理删除，管理员列表不再返回该记录。
    expect(presets.find((preset) => preset.id === localPreset.id)).toBeUndefined();

    const player = await login(server, 'player1');
    expect((await request(server, '/api/admin/ai-presets', { cookie: player })).status).toBe(403);
    expect((await request(server, '/api/admin/ai-presets', {
      method: 'POST', cookie: player, body: { name: 'Nope', baseUrl: 'https://evil.example/v1' },
    })).status).toBe(403);

    const available = await request(server, '/api/ai-presets', { cookie: player });
    expect(available.status).toBe(200);
    expect((await available.json() as { presets: AiPresetRow[] }).presets).toEqual([{
      id: primary.id, name: 'Primary v2', baseUrl: 'https://api.example.com/v1',
    }]);

    // 物理删除后不能再编辑或启用该预设。
    const deletedUpdate = await request(server, `/api/admin/ai-presets/${localPreset.id}`, {
      method: 'PATCH', cookie: admin,
      body: { name: 'Local v2', baseUrl: 'http://127.0.0.1:11435/v1' },
    });
    expect(deletedUpdate.status).toBe(404);
    expect((await deletedUpdate.json() as ErrorBody).error.code).toBe('ai-preset-not-found');
    expect((await request(server, `/api/admin/ai-presets/${localPreset.id}/enable`, {
      method: 'POST', cookie: admin,
    })).status).toBe(404);
    const stillAvailable = await request(server, '/api/ai-presets', { cookie: player });
    expect((await stillAvailable.json() as { presets: AiPresetRow[] }).presets).toEqual([{
      id: primary.id, name: 'Primary v2', baseUrl: 'https://api.example.com/v1',
    }]);

    const metadata = await request(server, '/api/admin/ai-presets', {
      method: 'POST', cookie: admin, body: { name: 'Metadata', baseUrl: 'http://169.254.169.254/latest' },
    });
    expect(metadata.status).toBe(400);
    expect((await metadata.json() as ErrorBody).error.code).toBe('invalid-ai-preset');

    const plaintext = await request(server, '/api/admin/ai-presets', {
      method: 'POST', cookie: admin, body: { name: 'Plaintext', baseUrl: 'http://api.example.com/v1' },
    });
    expect(plaintext.status).toBe(400);
    expect((await plaintext.json() as ErrorBody).error.code).toBe('invalid-ai-preset');

    const credentials = await request(server, '/api/admin/ai-presets', {
      method: 'POST', cookie: admin, body: { name: 'Creds', baseUrl: 'https://user:pass@api.example.com/v1' },
    });
    expect(credentials.status).toBe(400);
  });

  it('publishes administrator API docs links to accounts and clears them on request', async () => {
    const { server, admin } = await startAdminServer();
    const created = await request(server, '/api/admin/ai-presets', {
      method: 'POST', cookie: admin,
      body: { name: 'Docs', baseUrl: 'https://api.example.com/v1', docsUrl: '  https://docs.example.com/models?lang=zh#chat  ' },
    });
    expect(created.status).toBe(201);
    const preset = (await created.json() as { preset: AiPresetRow }).preset;
    expect(preset).toMatchObject({ docsUrl: 'https://docs.example.com/models?lang=zh#chat' });

    const player = await login(server, 'player1');
    const available = await request(server, '/api/ai-presets', { cookie: player });
    expect((await available.json() as { presets: AiPresetRow[] }).presets).toEqual([{
      id: preset.id, name: 'Docs', baseUrl: 'https://api.example.com/v1',
      docsUrl: 'https://docs.example.com/models?lang=zh#chat',
    }]);

    const cleared = await request(server, `/api/admin/ai-presets/${preset.id}`, {
      method: 'PATCH', cookie: admin, body: { docsUrl: null },
    });
    expect(cleared.status).toBe(200);
    expect((await cleared.json() as { preset: AiPresetRow }).preset).not.toHaveProperty('docsUrl');
    const withoutDocs = await request(server, '/api/ai-presets', { cookie: player });
    expect((await withoutDocs.json() as { presets: AiPresetRow[] }).presets).toEqual([{
      id: preset.id, name: 'Docs', baseUrl: 'https://api.example.com/v1',
    }]);

    const invalid = await request(server, '/api/admin/ai-presets', {
      method: 'POST', cookie: admin,
      body: { name: 'Bad docs', baseUrl: 'https://api.example.com/v1', docsUrl: 'javascript:alert(1)' },
    });
    expect(invalid.status).toBe(400);
  });

  it('cleans preset-bound credentials without changing the address', async () => {
    const { server, admin } = await startAdminServer();
    const player = await login(server, 'player1');

    const created = await request(server, '/api/admin/ai-presets', {
      method: 'POST', cookie: admin, body: { name: 'Primary', baseUrl: 'https://api.example.com/v1' },
    });
    const preset = (await created.json() as { preset: AiPresetRow }).preset;
    await request(server, '/api/accounts/me/ai-settings', {
      method: 'PUT', cookie: player,
      body: { entries: [{ id: 'one', presetId: preset.id, model: 'model-a', apiKey: 'sk-secret' }] },
    });

    expect((await request(server, `/api/admin/ai-presets/${preset.id}/cleanup`, {
      method: 'POST', cookie: player,
    })).status).toBe(403);

    const cleaned = await request(server, `/api/admin/ai-presets/${preset.id}/cleanup`, {
      method: 'POST', cookie: admin,
    });
    expect(cleaned.status).toBe(200);
    expect((await cleaned.json() as { preset: AiPresetRow }).preset).toMatchObject({
      id: preset.id, baseUrl: 'https://api.example.com/v1', revision: 2,
      disabledAt: null,
    });

    // 地址不变，但修订号变化后账号读到 hasKey=false，避免旧 key 继续发往该预设。
    const read = await request(server, '/api/accounts/me/ai-settings', { cookie: player });
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({
      entries: [{
        id: 'one', presetId: preset.id, baseUrl: 'https://api.example.com/v1', hasKey: false, available: true,
      }],
    });

    const refreshed = await request(server, '/api/accounts/me/ai-settings', {
      method: 'PUT', cookie: player,
      body: { entries: [{ id: 'one', presetId: preset.id, model: 'model-a', apiKey: 'sk-new' }] },
    });
    expect(refreshed.status).toBe(200);
    expect(await refreshed.json()).toMatchObject({ entries: [{ id: 'one', hasKey: true }] });

    expect((await request(server, '/api/admin/ai-presets/missing/cleanup', {
      method: 'POST', cookie: admin,
    })).status).toBe(404);
  });

  it('disables a preset reversibly and keeps existing credentials', async () => {
    const { server, admin } = await startAdminServer();
    const player = await login(server, 'player1');

    const created = await request(server, '/api/admin/ai-presets', {
      method: 'POST', cookie: admin, body: { name: 'Primary', baseUrl: 'https://api.example.com/v1' },
    });
    const preset = (await created.json() as { preset: AiPresetRow }).preset;
    await request(server, '/api/accounts/me/ai-settings', {
      method: 'PUT', cookie: player,
      body: { entries: [{ id: 'one', presetId: preset.id, model: 'model-a', apiKey: 'sk-secret' }] },
    });

    expect((await request(server, `/api/admin/ai-presets/${preset.id}/disable`, {
      method: 'POST', cookie: player,
    })).status).toBe(403);

    const disabled = await request(server, `/api/admin/ai-presets/${preset.id}/disable`, {
      method: 'POST', cookie: admin,
    });
    expect(disabled.status).toBe(200);
    expect((await disabled.json() as { preset: AiPresetRow }).preset).toMatchObject({
      id: preset.id, disabledAt: expect.any(Number),
    });

    // 禁用只把引用该预设的条目标记为不可用，整份配置仍可读取。
    const disabledRead = await request(server, '/api/accounts/me/ai-settings', { cookie: player });
    expect(disabledRead.status).toBe(200);
    expect(await disabledRead.json()).toMatchObject({
      entries: [{
        id: 'one', presetId: preset.id, baseUrl: null, model: 'model-a', hasKey: true, available: false,
      }],
    });
    const hidden = await request(server, '/api/ai-presets', { cookie: player });
    expect((await hidden.json() as { presets: AiPresetRow[] }).presets).toEqual([]);

    const enabled = await request(server, `/api/admin/ai-presets/${preset.id}/enable`, {
      method: 'POST', cookie: admin,
    });
    expect(enabled.status).toBe(200);
    expect((await enabled.json() as { preset: AiPresetRow }).preset).toMatchObject({
      id: preset.id, disabledAt: null,
    });

    // 启用后修订号未变，已保存的 key 恢复可用。
    const read = await request(server, '/api/accounts/me/ai-settings', { cookie: player });
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({
      entries: [{
        id: 'one', presetId: preset.id, baseUrl: 'https://api.example.com/v1', hasKey: true, available: true,
      }],
    });
    const available = await request(server, '/api/ai-presets', { cookie: player });
    expect((await available.json() as { presets: AiPresetRow[] }).presets).toEqual([{
      id: preset.id, name: 'Primary', baseUrl: 'https://api.example.com/v1',
    }]);
  });

  it('deletes a preset and blocks existing account configurations', async () => {
    const { server, admin } = await startAdminServer();
    const player = await login(server, 'player1');

    const created = await request(server, '/api/admin/ai-presets', {
      method: 'POST', cookie: admin, body: { name: 'Primary', baseUrl: 'https://api.example.com/v1' },
    });
    const preset = (await created.json() as { preset: AiPresetRow }).preset;
    const saved = await request(server, '/api/accounts/me/ai-settings', {
      method: 'PUT', cookie: player,
      body: { entries: [{ id: 'one', presetId: preset.id, model: 'model-a', apiKey: 'sk-secret' }] },
    });
    expect(saved.status).toBe(200);

    const deleted = await request(server, `/api/admin/ai-presets/${preset.id}`, {
      method: 'DELETE', cookie: admin,
    });
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ ok: true });
    const listing = await request(server, '/api/admin/ai-presets', { cookie: admin });
    // 物理删除后管理员列表不再返回该预设。
    expect((await listing.json() as { presets: AiPresetRow[] }).presets.find((row) => row.id === preset.id))
      .toBeUndefined();
    expect((await request(server, `/api/admin/ai-presets/${preset.id}`, {
      method: 'DELETE', cookie: admin,
    })).status).toBe(404);

    // 删除后条目保留并标记不可用，整份配置仍可读取；账号也不能继续引用它。
    const read = await request(server, '/api/accounts/me/ai-settings', { cookie: player });
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({
      entries: [{
        id: 'one', presetId: preset.id, baseUrl: null, model: 'model-a', hasKey: true, available: false,
      }],
    });

    const reused = await request(server, '/api/accounts/me/ai-settings', {
      method: 'PUT', cookie: player,
      body: { entries: [{ id: 'one', presetId: preset.id, model: 'model-a', apiKey: 'sk-new' }] },
    });
    expect(reused.status).toBe(400);
    expect((await reused.json() as ErrorBody).error.code).toBe('invalid-ai-settings');

    // 已删除预设同时从账号可选列表移除。
    const available = await request(server, '/api/ai-presets', { cookie: player });
    expect((await available.json() as { presets: AiPresetRow[] }).presets).toEqual([]);
  });

  it('stops accepting admin requests after the role is revoked', async () => {
    const { server, admin: cookie } = await startAdminServer();
    expect((await request(server, '/api/admin/accounts', { cookie })).status).toBe(200);

    await server.services.administration.setRoleByUsername('traveler', 'user');
    expect((await request(server, '/api/admin/accounts', { cookie })).status).toBe(403);
  });
});
