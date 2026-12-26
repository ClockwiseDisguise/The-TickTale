import { EventEmitter, once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { AccountId } from '@ticktale/core';
import { serverMessageSchema } from '@ticktale/protocol';
import { readServerConfig } from '../../src/infrastructure/env.js';
import type { ServerOptions } from '../../src/server.js';
import { captchaInput, createTestServer, PASSWORD, ROOM_KEY } from '../support/server-fixture.js';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => { for (const dispose of cleanup.splice(0).reverse()) await dispose(); });

interface AccountEventMessage {
  readonly kind: 'event';
  readonly type: string;
  readonly payload: Record<string, unknown>;
}

/** 账号级推送与房间事件共用 socket；这里只收集并等待指定事件。 */
class AccountEvents {
  private readonly emitter = new EventEmitter();
  private readonly messages: AccountEventMessage[] = [];
  constructor(socket: WebSocket) {
    socket.on('message', (data) => {
      const message = serverMessageSchema.parse(JSON.parse(data.toString()));
      if (message.kind === 'event' && 'payload' in message) {
        this.messages.push(message as AccountEventMessage);
        this.emitter.emit('message');
      }
    });
  }
  async wait(type: string, predicate: (message: AccountEventMessage) => boolean = () => true): Promise<AccountEventMessage> {
    const find = () => this.messages.find((message) => message.type === type && predicate(message));
    const immediate = find();
    if (immediate) return immediate;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { stop(); reject(new Error(`timed out waiting for ${type}`)); }, 5_000);
      const check = () => {
        const message = find();
        if (!message) return;
        stop();
        resolve(message);
      };
      const stop = () => { clearTimeout(timeout); this.emitter.off('message', check); };
      this.emitter.on('message', check);
    });
  }
  count(type: string): number {
    return this.messages.filter((message) => message.type === type).length;
  }
  /** 让已经在线路上、但尚未触发的推送有机会到达。 */
  async settle(): Promise<void> { await new Promise((resolve) => setTimeout(resolve, 100)); }
}

interface Session { readonly cookie: string; readonly id: string; readonly events: AccountEvents }

async function startServer(options: ServerOptions = {}) {
  const server = await createTestServer(options);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  cleanup.push(() => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const sockets: WebSocket[] = [];
  cleanup.push(async () => { for (const socket of sockets) socket.terminate(); });

  const login = async (username: string): Promise<Session> => {
    const response = await fetch(origin + '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: PASSWORD, ...captchaInput(server) }),
    });
    expect(response.status).toBe(200);
    const profile = (await response.json() as { profile: { id: string } }).profile;
    const cookie = response.headers.get('set-cookie')!.split(';')[0]!;
    const socket = new WebSocket(origin.replace('http:', 'ws:') + '/ws', { headers: { Cookie: cookie, Origin: origin } });
    await once(socket, 'open');
    sockets.push(socket);
    return { cookie, id: profile.id, events: new AccountEvents(socket) };
  };

  const call = async (session: Session, method: string, path: string, body?: unknown) => {
    const response = await fetch(origin + path, {
      method,
      headers: { Cookie: session.cookie, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  };

  return { origin, login, call, server };
}

describe('friend HTTP API and account events', () => {
  it('searches, requests, accepts and removes a friend with realtime notifications', async () => {
    const { login, call } = await startServer();
    const traveler = await login('traveler');
    const player = await login('player1');

    const searched = await call(traveler, 'GET', '/api/friends/search?q=player');
    expect(searched.status).toBe(200);
    const results = searched.body.results as Array<{ profile: { id: string }; relation: string }>;
    expect(results.map((result) => result.profile.id)).toContain(player.id);
    expect(results.every((result) => result.profile.id !== traveler.id)).toBe(true);
    expect(results.find((result) => result.profile.id === player.id)?.relation).toBe('none');

    const sent = await call(traveler, 'POST', '/api/friends/requests', { accountId: player.id, message: '一起玩吗' });
    expect(sent.status).toBe(201);
    const request = sent.body.request as { id: string };
    const incomingRequest = await player.events.wait('friend.requested');
    expect(incomingRequest.payload).toMatchObject({ request: { id: request.id, from: { id: traveler.id } } });

    expect((await call(traveler, 'POST', '/api/friends/requests', { accountId: player.id })).status).toBe(409);
    expect((await call(player, 'POST', '/api/friends/requests', { accountId: traveler.id })).status).toBe(409);
    expect((await call(player, 'GET', '/api/friends/requests')).body.incoming).toHaveLength(1);
    expect((await call(player, 'GET', '/api/friends/pending-count')).body).toEqual({ requests: 1, invitations: 0 });
    expect((await call(traveler, 'GET', '/api/friends/pending-count')).body).toEqual({ requests: 0, invitations: 0 });

    const accepted = await call(player, 'POST', `/api/friends/requests/${request.id}/accept`);
    expect(accepted.status).toBe(200);
    expect((await call(player, 'GET', '/api/friends/pending-count')).body).toEqual({ requests: 0, invitations: 0 });
    expect(accepted.body.friend).toMatchObject({ profile: { id: traveler.id } });
    const resolvedForRequester = await traveler.events.wait('friend.request-resolved', (message) =>
      (message.payload.requestId as string) === request.id);
    expect(resolvedForRequester.payload).toMatchObject({
      requestId: request.id, status: 'accepted', friend: { profile: { id: player.id } },
    });

    expect((await call(traveler, 'GET', '/api/friends')).body).toMatchObject({ total: 1, limit: 100 });
    expect(((await call(player, 'GET', '/api/friends')).body.friends as unknown[])).toHaveLength(1);
    const byName = await call(traveler, 'GET', '/api/friends/search?q=player1');
    expect((byName.body.results as Array<{ profile: { id: string }; relation: string }>).find((result) => result.profile.id === player.id)?.relation).toBe('friend');

    expect((await call(traveler, 'DELETE', `/api/friends/${player.id}`)).status).toBe(200);
    const removed = await player.events.wait('friend.removed');
    expect(removed.payload).toEqual({ accountId: traveler.id });
    expect((await call(traveler, 'DELETE', `/api/friends/${player.id}`)).status).toBe(409);
  });

  it('sets a viewer-private remark without notifying the other side', async () => {
    const { login, call } = await startServer();
    const traveler = await login('traveler');
    const player = await login('player1');
    const sent = await call(traveler, 'POST', '/api/friends/requests', { accountId: player.id });
    await call(player, 'POST', `/api/friends/requests/${(sent.body.request as { id: string }).id}/accept`);

    const updated = await call(traveler, 'PATCH', `/api/friends/${player.id}/remark`, { remark: '  老B  ' });
    expect(updated.status).toBe(200);
    expect(updated.body).toEqual({ accountId: player.id, remark: '老B' });

    const travelerFriends = (await call(traveler, 'GET', '/api/friends')).body.friends as Array<{ remark: string | null }>;
    expect(travelerFriends[0]?.remark).toBe('老B');
    const playerFriends = (await call(player, 'GET', '/api/friends')).body.friends as Array<{ remark: string | null }>;
    expect(playerFriends[0]?.remark).toBeNull();
    await player.events.settle();
    expect(player.events.count('friend.request-resolved')).toBe(1);

    // 空串清除备注，回到真实昵称。
    expect((await call(traveler, 'PATCH', `/api/friends/${player.id}/remark`, { remark: '   ' })).body).toEqual({ accountId: player.id, remark: null });
    expect((await call(traveler, 'GET', '/api/friends')).body.friends).toMatchObject([{ remark: null }]);

    expect((await call(traveler, 'PATCH', `/api/friends/${player.id}/remark`, { remark: 'x'.repeat(25) })).status).toBe(400);
    expect((await call(traveler, 'PATCH', `/api/friends/${player.id}/remark`, { remark: 'a\u0007b' })).status).toBe(400);
    expect((await call(traveler, 'PATCH', '/api/friends/invitations/remark', { remark: 'x' })).status).toBe(404);
    expect((await call(traveler, 'PATCH', '/api/friends/pending-count/remark', { remark: 'x' })).status).toBe(404);
    expect((await call(traveler, 'DELETE', '/api/friends/pending-count')).status).toBe(404);
  });

  it('rejects a remark for a non-friend', async () => {
    const { login, call } = await startServer();
    const traveler = await login('traveler');
    const player = await login('player1');
    const response = await call(traveler, 'PATCH', `/api/friends/${player.id}/remark`, { remark: 'x' });
    expect(response.status).toBe(409);
    expect(response.body).toMatchObject({ error: { code: 'not-friends' } });
  });

  it('drops a disabled sender from the request list, count and session', async () => {
    const { login, call, server } = await startServer();
    const traveler = await login('traveler');
    const player = await login('player1');

    expect((await call(traveler, 'POST', '/api/friends/requests', { accountId: player.id })).status).toBe(201);
    expect((await call(player, 'GET', '/api/friends/pending-count')).body).toEqual({ requests: 1, invitations: 0 });

    await server.services.administration.disable(traveler.id as AccountId);

    const list = await call(player, 'GET', '/api/friends/requests');
    expect(list.body.incoming).toEqual([]);
    expect((await call(player, 'GET', '/api/friends/pending-count')).body).toEqual({ requests: 0, invitations: 0 });
    expect((await call(traveler, 'GET', '/api/auth/me')).status).toBe(401);
  });

  it('supports declining and cancelling friend requests', async () => {
    const { login, call } = await startServer();
    const traveler = await login('traveler');
    const player = await login('player1');
    const third = await login('player2');

    const first = (await call(traveler, 'POST', '/api/friends/requests', { accountId: player.id })).body.request as { id: string };
    expect((await call(player, 'POST', `/api/friends/requests/${first.id}/decline`)).status).toBe(200);
    expect((await call(traveler, 'GET', '/api/friends/requests')).body.outgoing).toHaveLength(0);
    await traveler.events.wait('friend.request-resolved', (message) =>
      (message.payload.requestId as string) === first.id && message.payload.status === 'declined');

    const second = (await call(traveler, 'POST', '/api/friends/requests', { accountId: third.id })).body.request as { id: string };
    expect((await call(traveler, 'DELETE', `/api/friends/requests/${second.id}`)).status).toBe(200);
    expect((await call(third, 'GET', '/api/friends/requests')).body.incoming).toHaveLength(0);
    await third.events.wait('friend.request-resolved', (message) =>
      (message.payload.requestId as string) === second.id && message.payload.status === 'cancelled');

    expect((await call(traveler, 'POST', '/api/friends/requests', { accountId: traveler.id })).status).toBe(400);
    expect((await call(traveler, 'GET', '/api/friends/search?q=')).status).toBe(400);
    // 集合子路径不能被当成账号 id，非法编码也不能变成 500。
    expect((await call(traveler, 'DELETE', '/api/friends/invitations')).status).toBe(404);
    expect((await call(traveler, 'DELETE', '/api/friends/%E0%A4%A')).status).toBe(400);
  });

  it.each(['cancel', 'decline', 'unfriend', 'double'] as const)(
    '在好友查询期间竞争 %s',
    async kind => {
      const { server, call, login } = await startServer();

      const a = await login('traveler');
      const b = await login('player1');

      const send = await call(
        a,
        'POST',
        '/api/friends/requests',
        { accountId: b.id },
      );

      const req = (send.body.request as { id: string }).id;

      expect((await call(
        b,
        'POST',
        `/api/friends/requests/${req}/accept`,
      )).status).toBe(200);

      expect((await call(a, 'POST', '/api/rooms', {
        title: '并发局',
        seatCount: 5,
        roomKey: ROOM_KEY,
      })).status).toBe(201);

      const row = await call(
        a,
        'POST',
        '/api/friends/invitations',
        { accountId: b.id },
      );

      const url = '/api/friends/invitations/' +
        (row.body.invitation as { id: string }).id;

      const friends = server.services.friends;
      const original = friends.areFriends;

      let enter!: () => void;
      let go!: () => void;

      const entered = new Promise<void>(r => { enter = r; });
      const pause = new Promise<void>(r => { go = r; });

      friends.areFriends = async (x, y) => {
        friends.areFriends = original;

        const ok = await original.call(friends, x, y);

        enter();
        await pause;

        return ok;
      };

      const accept = () => call(b, 'POST', url + '/accept');

      const first = accept();

      try {
        await entered;

        if (kind !== 'double') {
          const revoked = kind === 'decline' ? await call(b, 'POST', url + '/decline')
            : await call(a, 'DELETE', kind === 'unfriend' ? '/api/friends/' + b.id : url);
          expect(revoked.status).toBe(200);

          go();

          expect((await first).status).toBe(404);

          expect(
            (await call(b, 'GET', '/api/rooms/mine'))
              .body.activeRoom,
          ).toBeNull();
        } else {
          const second = await accept();

          go();

          const responses = await Promise.all([first, second]);

          expect(responses.map(x => x.status).sort())
            .toEqual([200, 404]);

          await a.events.wait('invitation.resolved');
          await a.events.settle();

          expect(
            a.events.count('invitation.resolved'),
          ).toBe(1);
        }
      } finally {
        go();
        friends.areFriends = original;
      }
    },
    15000,
  );

  it('invites a friend into a lobby and lets them accept without the room key', async () => {
    const { origin, login, call } = await startServer();
    const traveler = await login('traveler');
    const player = await login('player1');

    const invitedWithoutFriendship = await call(traveler, 'POST', '/api/friends/invitations', { accountId: player.id });
    expect(invitedWithoutFriendship.status).toBe(409);

    const sent = await call(traveler, 'POST', '/api/friends/requests', { accountId: player.id });
    await call(player, 'POST', `/api/friends/requests/${(sent.body.request as { id: string }).id}/accept`);

    expect((await call(traveler, 'POST', '/api/friends/invitations', { accountId: player.id })).status).toBe(409);

    const roomResponse = await fetch(origin + '/api/rooms', {
      method: 'POST', headers: { Cookie: traveler.cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '好友局', seatCount: 5, roomKey: ROOM_KEY }),
    });
    expect(roomResponse.status).toBe(201);

    const invited = await call(traveler, 'POST', '/api/friends/invitations', { accountId: player.id });
    expect(invited.status).toBe(201);
    const invitation = invited.body.invitation as { id: string; room: { title: string } };
    expect(invitation.room.title).toBe('好友局');
    const received = await player.events.wait('invitation.received');
    expect(received.payload).toMatchObject({ invitation: { id: invitation.id, room: { title: '好友局' } } });

    // 重复邀请复用同一条记录，不重复推送。
    const repeated = await call(traveler, 'POST', '/api/friends/invitations', { accountId: player.id });
    expect(repeated.status).toBe(201);
    expect((repeated.body.invitation as { id: string }).id).toBe(invitation.id);
    await player.events.settle();
    expect(player.events.count('invitation.received')).toBe(1);

    const list = await call(player, 'GET', '/api/friends/invitations');
    expect((list.body.incoming as unknown[])).toHaveLength(1);
    expect((await call(player, 'GET', '/api/friends/pending-count')).body).toEqual({ requests: 0, invitations: 1 });
    expect((await call(traveler, 'GET', '/api/friends/pending-count')).body).toEqual({ requests: 0, invitations: 0 });

    const accepted = await call(player, 'POST', `/api/friends/invitations/${invitation.id}/accept`);
    expect((await call(player, 'GET', '/api/friends/pending-count')).body).toEqual({ requests: 0, invitations: 0 });
    expect(accepted.status).toBe(200);
    const room = accepted.body.room as { members: Array<{ accountId: string }> };
    expect(room.members.map((member) => member.accountId)).toContain(player.id);
    const resolved = await traveler.events.wait('invitation.resolved');
    expect(resolved.payload).toEqual({ invitationId: invitation.id, status: 'accepted' });

    const again = await call(player, 'POST', `/api/friends/invitations/${invitation.id}/accept`);
    expect(again.status).toBe(404);
  });

  it('revokes pending invitations when the friendship ends', async () => {
    const { origin, login, call } = await startServer();
    const traveler = await login('traveler');
    const player = await login('player1');

    const sent = await call(traveler, 'POST', '/api/friends/requests', { accountId: player.id });
    await call(player, 'POST', `/api/friends/requests/${(sent.body.request as { id: string }).id}/accept`);
    const roomResponse = await fetch(origin + '/api/rooms', {
      method: 'POST', headers: { Cookie: traveler.cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '解除好友', seatCount: 5, roomKey: ROOM_KEY }),
    });
    expect(roomResponse.status).toBe(201);
    const invitation = (await call(traveler, 'POST', '/api/friends/invitations', { accountId: player.id })).body.invitation as { id: string };
    expect((await call(player, 'GET', '/api/friends/invitations')).body.incoming).toHaveLength(1);

    expect((await call(traveler, 'DELETE', `/api/friends/${player.id}`)).status).toBe(200);
    await player.events.wait('invitation.resolved', (message) =>
      message.payload.invitationId === invitation.id && message.payload.status === 'cancelled');
    expect((await call(player, 'GET', '/api/friends/invitations')).body.incoming).toHaveLength(0);
    expect((await call(player, 'POST', `/api/friends/invitations/${invitation.id}/accept`)).status).toBe(404);
  });

  it('lets the inviter cancel and the invitee decline', async () => {
    const { origin, login, call } = await startServer();
    const traveler = await login('traveler');
    const player = await login('player1');
    const third = await login('player2');
    for (const target of [player, third]) {
      const sent = await call(traveler, 'POST', '/api/friends/requests', { accountId: target.id });
      await call(target, 'POST', `/api/friends/requests/${(sent.body.request as { id: string }).id}/accept`);
    }
    const roomResponse = await fetch(origin + '/api/rooms', {
      method: 'POST', headers: { Cookie: traveler.cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '取消邀请', seatCount: 5, roomKey: ROOM_KEY }),
    });
    expect(roomResponse.status).toBe(201);

    const first = (await call(traveler, 'POST', '/api/friends/invitations', { accountId: player.id })).body.invitation as { id: string };
    expect((await call(traveler, 'DELETE', `/api/friends/invitations/${first.id}`)).status).toBe(200);
    await player.events.wait('invitation.resolved', (message) =>
      (message.payload.invitationId as string) === first.id && message.payload.status === 'cancelled');

    const second = (await call(traveler, 'POST', '/api/friends/invitations', { accountId: third.id })).body.invitation as { id: string };
    expect((await call(player, 'POST', `/api/friends/invitations/${second.id}/decline`)).status).toBe(404);
    expect((await call(third, 'POST', `/api/friends/invitations/${second.id}/decline`)).status).toBe(200);
    await traveler.events.wait('invitation.resolved', (message) =>
      (message.payload.invitationId as string) === second.id && message.payload.status === 'declined');
  });

  it('notifies another inviter when the invitee joins through a different invitation', async () => {
    const { origin, login, call } = await startServer();
    const traveler = await login('traveler');
    const player = await login('player1');
    const third = await login('player2');
    for (const [from, to] of [[traveler, player], [third, player]] as const) {
      const sent = await call(from, 'POST', '/api/friends/requests', { accountId: to.id });
      await call(to, 'POST', `/api/friends/requests/${(sent.body.request as { id: string }).id}/accept`);
    }

    const roomResponse = await fetch(origin + '/api/rooms', {
      method: 'POST', headers: { Cookie: traveler.cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '同房邀请', seatCount: 5, roomKey: ROOM_KEY }),
    });
    expect(roomResponse.status).toBe(201);
    const room = await roomResponse.json() as { id: string };
    expect((await call(third, 'POST', `/api/rooms/${room.id}/join`, { roomKey: ROOM_KEY })).status).toBe(200);

    const fromTraveler = (await call(traveler, 'POST', '/api/friends/invitations', { accountId: player.id })).body.invitation as { id: string };
    const fromThird = (await call(third, 'POST', '/api/friends/invitations', { accountId: player.id })).body.invitation as { id: string };

    expect((await call(player, 'POST', `/api/friends/invitations/${fromTraveler.id}/accept`)).status).toBe(200);
    const cancelled = await third.events.wait('invitation.resolved', (message) =>
      message.payload.invitationId === fromThird.id);
    expect(cancelled.payload).toEqual({ invitationId: fromThird.id, status: 'cancelled' });
    expect((await call(third, 'GET', '/api/friends/invitations')).body.outgoing).toHaveLength(0);
  });

  it('rate limits friend calls per account', async () => {
    const config = readServerConfig({
      TICKTALE_STORAGE: 'memory', TICKTALE_AUTH_RATE_LIMIT: '1000', TICKTALE_FRIENDS_RATE_LIMIT: '1',
    });
    const { origin, login, call } = await startServer({ config });
    const traveler = await login('traveler');
    expect((await call(traveler, 'GET', '/api/friends')).status).toBe(200);

    const limited = await fetch(origin + '/api/friends', { headers: { Cookie: traveler.cookie } });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await limited.json()).toMatchObject({ error: { code: 'rate-limited' } });

    const player = await login('player1');
    expect((await call(player, 'GET', '/api/friends')).status).toBe(200);
  });
});
