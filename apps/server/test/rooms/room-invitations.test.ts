import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import WebSocket, { type RawData } from 'ws';
import { adminGameRecordDetailSchema, adminGameRecordListSchema, journalPageSchema, PROTOCOL_VERSION, roomViewSchema, serverMessageSchema, snapshotSchema, type ServerResponse, type SnapshotDto } from '@ticktale/protocol';
import { troubleBrewingCatalogue } from '@ticktale/characters';
import { captchaInput, createTestServer, PASSWORD, ROOM_KEY } from '../support/server-fixture.js';

const close: Array<() => Promise<void>> = [];
afterEach(async () => { for (const fn of close.splice(0)) await fn(); });

async function setup() {
  let time = Date.now();
  const server = await createTestServer({ now: () => time });
  const sockets: WebSocket[] = [];
  close.push(async () => { sockets.forEach(socket => socket.terminate()); await server.shutdown(); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const send = (path: string, cookie = '', body?: unknown) => fetch(origin + '/api/' + path, {
    headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
    method: body === undefined ? 'GET' : 'POST', body: JSON.stringify(body),
  });
  async function guest(displayName: string) {
    const result = await send('auth/guest', '', { displayName });
    expect(result.status).toBe(201);
    expect(await result.json()).toMatchObject({ guest: true, displayName });
    expect(result.headers.get('set-cookie')).toContain('HttpOnly');
    return result.headers.get('set-cookie')!.split(';')[0]!;
  }
  const signIn = (cookie = '') => send('auth/login', cookie, { username: 'traveler', password: PASSWORD, ...captchaInput(server) });
  async function login() {
    const account = await signIn();
    return account.headers.get('set-cookie')!.split(';')[0]!;
  }
  async function connect(cookie: string, onSnapshot?: (snapshot: SnapshotDto) => void) {
    const socket = new WebSocket(origin.replace('http:', 'ws:') + '/ws', { headers: { Cookie: cookie, Origin: origin } });
    sockets.push(socket);
    await once(socket, 'open');
    if (onSnapshot) socket.on('message', data => {
      const message = serverMessageSchema.parse(JSON.parse(data.toString()));
      if (message.kind === 'event' && message.type === 'session.updated') onSnapshot(message.payload);
    });
    return (type: string, payload: unknown) => new Promise<ServerResponse>((resolve, reject) => {
      const requestId = randomUUID();
      const timer = setTimeout(() => { socket.off('message', receive); reject(new Error('No response to ' + type)); }, 4000);
      function receive(data: RawData) {
        const response = serverMessageSchema.parse(JSON.parse(data.toString()));
        if (response.kind !== 'response' || response.requestId !== requestId) return;
        clearTimeout(timer);
        socket.off('message', receive);
        resolve(response);
      }
      socket.on('message', receive);
      socket.send(JSON.stringify({ version: PROTOCOL_VERSION, kind: 'request', type, payload, requestId }));
    });
  }
  return { guest, login, signIn, send, connect, services: server.services, advance: (ms: number) => { time += ms; } };
}

it('切换账号不能无提示地撤销活跃房间的游客身份', async () => {
  const { guest, send, signIn } = await setup();
  const cookie = await guest('游客房主');
  const created = await send('rooms', cookie, { title: '继续原局' });
  expect(created.status).toBe(201);
  const attempt = await signIn(cookie);
  expect(attempt.status).toBe(409);
  expect(await attempt.json()).toMatchObject({ error: { code: 'active-room' } });
  expect(await (await send('rooms/mine', cookie)).json()).toMatchObject({ activeRoom: { title: '继续原局' } });
  const idle = await guest('暂未入座');
  expect((await signIn(idle)).status).toBe(200);
});

it('开局后凭邀请旁观并申请旅行者，广播仅给说书人和本人发送阵营', async () => {
  const { guest, send, connect } = await setup();
  const owner = await guest('说书人');
  const { id: roomId } = roomViewSchema.parse(await (await send('rooms', owner, { title: '旅行团' })).json());
  const path = 'rooms/' + roomId;
  const invite = await (await send(path + '/share', owner, { kind: 'normal' })).json() as { token: string };
  const host = await connect(owner);
  const updates: SnapshotDto[] = [];
  for (let seat = 1; seat <= 5; seat++) {
    const player = await guest('玩家' + seat);
    expect((await send(path + '/join', player, {})).status).toBe(200);
    const client = await connect(player, seat === 1 ? snapshot => updates.push(snapshot) : undefined);
    expect(await client('room.sit', { roomId, seat })).toMatchObject({ ok: true });
    if (seat === 1) await client('session.get', { roomId });
  }
  const configuration = {
    seatCount: 5, script: { id: 'trouble-brewing', name: '暗流涌动', roles: troubleBrewingCatalogue.map(role => role.id), minPlayers: 5, maxPlayers: 15 },
    times: { night: 45, chat: 300, nomination: 30, debate: 60, vote: 5 },
    rolePresets: ['mayor', 'soldier', 'virgin', 'poisoner', 'imp'].map((role, index) => ({ role, seat: index + 1 })),
  };
  expect(await host('game.start', { roomId, configuration })).toMatchObject({ ok: true });
  await expect.poll(() => host('session.get', { roomId })).toMatchObject({ ok: true, result: { game: { lifecycle: 'ready', busy: false } } });
  expect(await (await send('room-invites/preview', '', invite)).json()).toMatchObject({ status: 'playing', canRequest: true });
  const late = await guest('来客');
  const joined = roomViewSchema.parse(await (await send(path + '/join', late, { inviteToken: invite.token })).json());
  const newcomer = joined.members.find(member => member.displayName === '来客')!;
  expect(newcomer.seat).toBeNull();
  const observer = await connect(late);
  expect(await observer('room.tableAction', { roomId, action: { kind: 'request' } })).toMatchObject({ ok: true });
  expect(await host('session.get', { roomId })).toMatchObject({ result: { room: { extras: { requests: [newcomer.accountId] } } } });
  const action = { kind: 'admit', accountId: newcomer.accountId, alignment: 'evil', role: 'judge', after: 2 };
  expect(await observer('room.tableAction', { roomId, action })).toMatchObject({ ok: false });
  expect(await host('room.tableAction', { roomId, action })).toMatchObject({
    ok: true, result: { seatCount: 5, extras: { order: [1, 2, 6, 3, 4, 5], travelers: [{ seat: 6, alignment: 'evil' }] } },
  });
  const personal = await observer('session.get', { roomId });
  expect(personal).toMatchObject({
    result: { room: { extras: { travelers: [{ seat: 6, alignment: 'evil' }] } },
      game: { self: { seat: 6, role: 'judge', alignment: 'evil' } } },
  });
  await expect.poll(() => updates.at(-1)?.room.extras?.travelers[0]?.role).toBe('judge');
  for (const { room, game } of updates) {
    expect(room.extras?.requests).toBeUndefined();
    expect(room.extras?.travelers[0]?.alignment).toBeUndefined();
    expect(game?.players.find(player => player.seat === 6)?.alignment).toBeUndefined();
  }

  // 同一座号的下一位旅行者只能读取本人的身份，不能取得前任的恶魔互认信息或私聊。
  const snapshot = snapshotSchema.parse(personal.ok && personal.result);
  const journal = { roomId, afterOffset: 0, epoch: snapshot.game!.journalEpoch };
  const messages = async (client: typeof observer) => {
    const page = await client('session.journal', journal);
    return journalPageSchema.parse(page.ok && page.result).entries.flatMap(({ event }) =>
      event.type === 'information.received' ? [event.actualMessage] : []);
  };
  expect(await messages(observer)).toContainEqual(expect.objectContaining({ type: 'teamRecognition' }));
  expect(await host('chat.send', { roomId, channel: 'direct', peerAccountId: newcomer.accountId, body: '仅前任可见' })).toMatchObject({ ok: true });
  const history = { roomId, channel: 'direct', peerAccountId: joined.hostId, afterOffset: 0 };
  expect(await observer('chat.history', history)).toMatchObject({ result: { entries: [{ body: '仅前任可见' }] } });
  const id = snapshot.room.extras!.travelers[0]!.id;
  expect(await host('room.tableAction', { roomId, action: { kind: 'depart', id } })).toMatchObject({ ok: true });
  const replacement = await guest('新客');
  const lobby = roomViewSchema.parse(await (await send(path + '/join', replacement, { inviteToken: invite.token })).json());
  const accountId = lobby.members.find(member => member.displayName === '新客')!.accountId;
  const next = await connect(replacement);
  expect(await next('room.tableAction', { roomId, action: { kind: 'request' } })).toMatchObject({ ok: true });
  expect(await host('room.tableAction', { roomId, action: { ...action, accountId, alignment: 'good' } })).toMatchObject({ ok: true });
  const current = await next('session.get', { roomId });
  const game = snapshotSchema.parse(current.ok && current.result).game!;
  expect(game.self).toMatchObject({ seat: 6, alignment: 'good' });
  expect(game.journalEpoch).not.toBe(journal.epoch);
  expect(await messages(next)).toEqual([expect.objectContaining({ type: 'identity', alignment: 'good' })]);
  expect(await next('chat.history', history)).toMatchObject({ result: { entries: [], head: 0 } });
  expect(await next('room.leave', { roomId })).toMatchObject({ ok: false });
  expect(await observer('room.leave', { roomId })).toMatchObject({ ok: true });
}, 15_000);

it('keeps multiplayer guests out of accounts, supports mixed keyless rooms and restores the same seat over WebSocket', async () => {
  const { guest, send, login, connect } = await setup();
  const owner = await guest('小钟');
  const player = await guest('阿月');
  const account = await login();
  expect((await send('auth/guest', account, { displayName: '游客' })).status).toBe(403);
  expect((await send('auth/guest', '', { displayName: '滥用', role: 'admin' })).status).toBe(400);
  for (const path of ['friends', 'scripts', 'admin/rooms']) expect((await send(path, owner)).status).toBe(401);
  const created = await send('rooms', owner, { title: '空白密钥' });
  expect(created.status).toBe(201);
  const { id: roomId } = await created.json() as { id: string };
  expect(await (await send('rooms', account)).json()).toEqual([]);
  const join = 'rooms/' + roomId + '/join';
  expect((await send(join, account, {})).status).toBe(200);
  expect((await send(join, player, {})).status).toBe(200);
  const host = await connect(owner);
  expect(await host('room.chooseStoryteller', { roomId, kind: 'ai' })).toMatchObject({ ok: false, error: { code: 'forbidden' } });
  expect(await host('room.fillAiSeats', { roomId })).toMatchObject({ ok: false, error: { code: 'forbidden' } });
  expect(await (await connect(player))('room.sit', { roomId, seat: 1 })).toMatchObject({ ok: true });
  expect(await (await connect(player))('session.get', { roomId })).toMatchObject({
    ok: true, result: { room: { members: expect.arrayContaining([
      expect.objectContaining({ guest: true, displayName: '阿月', seat: 1 }), expect.objectContaining({ displayName: 'traveler' }),
    ]) } },
  });
  expect(await host('room.setKey', { roomId, roomKey: ROOM_KEY })).toMatchObject({ ok: true, result: { hasKey: true } });
  expect(await host('room.setKey', { roomId, roomKey: null })).toMatchObject({ ok: true, result: { hasKey: false } });
});

it('binds invitations to the current room and permissions without revealing a password or admitting a preview', async () => {
  const { guest, send, login } = await setup();
  const owner = await login();
  const player = await guest('玩家');
  const { id } = await (await send('rooms', owner, { title: '晚场', roomKey: ROOM_KEY })).json() as { id: string };
  const path = 'rooms/' + id;
  const share = async (kind: string) => {
    const response = await send(path + '/share', owner, { kind });
    expect(response.status).toBe(200);
    return (await response.json() as { token: string }).token;
  };
  const normal = await share('normal'), bypass = await share('bypass');
  expect(normal).toMatch(/^[A-Za-z0-9]{8}$/);
  expect(bypass).toMatch(/^[A-Za-z0-9]{8}$/);
  expect(normal).not.toBe(bypass);
  expect(await share('normal')).toBe(normal);
  const preview = (token: string) => send('room-invites/preview', '', { token });
  expect(await (await preview(bypass)).json()).toEqual({
    id, title: '晚场', hasKey: true, allowGuests: true, bypass: true, memberCount: 1, memberLimit: 32, status: 'lobby',
  });
  expect(await (await send(path + '/join', player, { inviteToken: normal })).json()).toMatchObject({ error: { code: 'room-key-required' } });
  expect((await send(path + '/access', owner, { resetBypass: true })).status).toBe(200);
  expect((await preview(bypass)).status).toBe(409);
  expect((await send(path + '/join', player, { inviteToken: bypass })).status).toBe(409);
  const fresh = await share('bypass');
  await send(path + '/access', owner, { allowGuests: false });
  expect((await send(path + '/join', player, { inviteToken: fresh })).status).toBe(403);
  await send(path + '/access', owner, { allowGuests: true });
  const joined = await send(path + '/join', player, { inviteToken: fresh });
  expect(joined.status).toBe(200);
  const body = await joined.text();
  for (const value of [normal, fresh, ROOM_KEY, 'keyHash']) expect(body).not.toContain(value);
  expect((await send(path + '/share', player, { kind: 'bypass' })).status).toBe(403);
  expect((await send(path + '/access', player, { allowGuests: false })).status).toBe(403);
  await send(path + '/access', owner, { linksEnabled: false, allowGuests: false });
  expect((await preview(normal)).status).toBe(409);
  expect((await send(path + '/join', player, {})).status).toBe(200);
});

it('shares the invitation join limit across HTTP and WebSocket without blocking manual entry', async () => {
  const { guest, login, send, connect, advance } = await setup();
  const owner = await guest('房主');
  const player = await login();
  const { id } = await (await send('rooms', owner, { title: '晚场', roomKey: ROOM_KEY })).json() as { id: string };
  const path = 'rooms/' + id;
  const { token } = await (await send(path + '/share', owner, { kind: 'normal' })).json() as { token: string };
  const join = () => send(path + '/join', player, { inviteToken: token });
  const ws = await connect(player);
  for (let i = 0; i < 20; i++) {
    expect(await (await join()).json()).toMatchObject({ error: { code: 'room-key-required' } });
  }
  expect(await ws('room.join', { roomId: id, inviteToken: token })).toMatchObject({ error: { code: 'join-cooldown' } });
  expect((await join()).status).toBe(429);
  expect((await send(path + '/join', player, { roomKey: ROOM_KEY })).status).toBe(200);
  advance(60_000);
  expect((await join()).status).toBe(200);
});

it('renews the 24-hour idle window and revokes the temporary identity on logout', async () => {
  const { guest, send, advance } = await setup();
  const cookie = await guest('甲');
  const day = 86_400_000;
  advance(day - 1000);
  expect((await send('auth/me', cookie)).status).toBe(200);
  advance(day - 1000);
  expect((await send('auth/me', cookie)).status).toBe(200);
  advance(day);
  expect((await send('auth/me', cookie)).status).toBe(401);
  const other = await guest('乙');
  expect((await send('auth/logout', other, {})).status).toBe(200);
  expect((await send('auth/me', other)).status).toBe(401);
});

it('未发牌的游客房在关闭后可由管理员按混合成员和已离房昵称查到', async () => {
  const { guest, send, services, login, connect, advance } = await setup();
  const owner = await guest('游客房主');
  const member = await login();
  const history = 'admin/rooms/history';
  expect((await send(history, owner)).status).toBe(401);
  expect((await send(history, member)).status).toBe(403);
  const { id: roomId, createdAt } = roomViewSchema.parse(await (await send('rooms', owner, { title: '临时桌' })).json());
  await send('rooms/' + roomId + '/join', member, {});
  await services.administration.setRoleByUsername('traveler', 'admin');
  const admin = await login();
  const live = await (await send('admin/rooms?kind=mixed', admin)).json() as { rooms: { instanceId: string }[] };
  expect(live).toMatchObject({ total: 1, rooms: [{ id: roomId, peakMembers: 2 }], overview: { guests: 1, mixed: 1, members: 2 } });
  expect(await (await send(history, admin)).json()).toMatchObject({ total: 0 });
  expect(await (await connect(admin))('room.leave', { roomId })).toMatchObject({ ok: true });
  advance(2000);
  expect(await (await connect(owner))('room.close', { roomId })).toMatchObject({ ok: true });
  expect(await (await send('admin/rooms', admin)).json()).toMatchObject({ total: 0 });
  const result = await (await send(history + '?query=traveler&kind=mixed', admin)).json();
  expect(result).toMatchObject({ total: 1, rooms: [{ roomId, instanceId: live.rooms[0]!.instanceId,
    createdAt, closedAt: createdAt + 2000, peakMembers: 2, peakGuests: 1, hostDisplayName: '游客房主', gameIds: [] }] });
  expect(JSON.stringify(result)).not.toMatch(/hostId|keyHash|"members"|search|traveler|password|cookie/i);
});

it('混合局与账号局共用对局归档，只有管理员能复盘且不计入玩家战绩', async () => {
  const { guest, login, send, connect, services } = await setup();
  const start = vi.spyOn(services.gameArchive, 'start');
  const record = vi.spyOn(services.gameStats, 'recordGame');
  const owner = await guest('说书人');
  const { id: roomId } = await (await send('rooms', owner, { title: '游客局' })).json() as { id: string };
  const host = await connect(owner);
  expect(await host('game.start', { roomId })).toMatchObject({ ok: false });
  for (let seat = 1; seat <= 5; seat++) {
    const player = seat === 1 ? await login() : await guest('玩家' + seat);
    expect((await send('rooms/' + roomId + '/join', player, {})).status).toBe(200);
    expect(await (await connect(player))('room.sit', { roomId, seat })).toMatchObject({ ok: true });
  }
  const configuration = {
    seatCount: 5, script: { id: 'trouble-brewing', name: '暗流涌动', roles: troubleBrewingCatalogue.map(role => role.id), minPlayers: 5, maxPlayers: 15 },
    times: { night: 45, chat: 300, nomination: 30, debate: 60, vote: 5 },
    rolePresets: ['mayor', 'soldier', 'virgin', 'poisoner', 'imp'].map((role, index) => ({ role, seat: index + 1 })),
  };
  const started = await host('game.start', { roomId, configuration });
  expect(started, JSON.stringify(started)).toMatchObject({ ok: true });
  await expect.poll(() => host('session.get', { roomId })).toMatchObject({ ok: true, result: { game: { lifecycle: 'ready', busy: false } } });
  expect(await host('vote.advance', { roomId, voteId: 'stale' })).toMatchObject({ ok: false });
  expect(await host('game.command', { roomId, command: { type: 'forceEnd', winner: 'good', reason: '游客体验结束' } })).toMatchObject({ ok: true });
  await expect.poll(() => host('session.get', { roomId })).toMatchObject({ ok: true, result: { room: { status: 'finished' } } });
  expect(await host('room.close', { roomId })).toMatchObject({ ok: true });
  expect(start).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ guestArchive: true }));
  expect(record).not.toHaveBeenCalled();
  await services.administration.setRoleByUsername('traveler', 'admin');
  const admin = await login();
  const list = adminGameRecordListSchema.parse(await (await send('admin/games?identity=mixed&query=' + roomId, admin)).json());
  expect(list).toMatchObject({ items: [{ roomId, winner: 'good', status: 'finished', seatCount: 5, scriptName: '暗流涌动', guest: {
    identity: 'mixed',
  } }] });
  expect(list.items[0]!.guest!.codes).toHaveLength(5);
  expect(await (await send('admin/rooms/history?kind=mixed', admin)).json()).toMatchObject({
    total: 1, rooms: [{ roomId, peakMembers: 6, gameIds: [list.items[0]!.gameId] }], overview: { games: 1 },
  });
  const detail = 'games/' + list.items[0]!.gameId;
  expect(adminGameRecordDetailSchema.parse(await (await send('admin/' + detail, admin)).json()).participants).toHaveLength(6);
  const log = await (await send('admin/' + detail + '/events', admin)).json();
  expect(log).toMatchObject({ scope: 'full', items: expect.arrayContaining([
    expect.objectContaining({ payload: expect.objectContaining({ kind: 'journal', entry: expect.objectContaining({
      event: expect.objectContaining({ type: 'game.ended', winner: 'good' }),
    }) }) }),
  ]) });
  expect((await send(detail + '/events', admin)).status).toBe(404);
  const roomGames = await (await send('admin/games?roomId=' + roomId + '&source=room&period=today', admin)).json();
  expect(roomGames).toMatchObject({ items: [{ gameId: list.items[0]!.gameId, guest: { identity: 'mixed' } }] });
  expect((await send('games/' + list.items[0]!.gameId, admin)).status).toBe(404);
  expect(await (await send('admin/usage/guests', admin)).json()).toMatchObject({ guests: { room: { finished: 1, sessions: 5 } } });
}, 15_000);
