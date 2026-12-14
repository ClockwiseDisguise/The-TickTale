import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import {
  PROTOCOL_VERSION, clientRequestSchema, serverMessageSchema, snapshotSchema,
  type AccountProfileDto, type ChatMessageEventDto, type ChatViewDto, type ClientRequest, type ServerMessage, type ServerResponse,
} from '@ticktale/protocol';
import { createOfficialRegistry } from '@ticktale/characters';
import { standardScript } from '../../src/application/rooms/roles.js';
import { captchaInput, createTestServer, PASSWORD, ROOM_KEY } from '../support/server-fixture.js';

const USERNAMES = ['traveler', 'player1', 'player2', 'player3', 'player4', 'player5', 'player6', 'player7', 'observer'] as const;
type Username = typeof USERNAMES[number];

class ChatPeer {
  readonly messages: ServerMessage[] = [];
  private readonly pending = new Map<string, { resolve: (response: ServerResponse) => void; timer: ReturnType<typeof setTimeout> }>();

  constructor(readonly socket: WebSocket) {
    socket.on('message', data => {
      const message = serverMessageSchema.parse(JSON.parse(data.toString()));
      this.messages.push(message);
      if (message.kind !== 'response') return;
      const pending = this.pending.get(message.requestId);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(message.requestId);
      pending.resolve(message);
    });
  }

  async request(type: ClientRequest['type'], payload: unknown, requestId: string = randomUUID()): Promise<ServerResponse> {
    const request = clientRequestSchema.parse({ version: PROTOCOL_VERSION, kind: 'request', type, payload, requestId });
    const response = new Promise<ServerResponse>((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(requestId); reject(new Error(`No response to ${type}`)); }, 5000);
      this.pending.set(requestId, { resolve, timer });
    });
    this.socket.send(JSON.stringify(request));
    return response;
  }

  chats(): ChatMessageEventDto[] {
    return this.messages.filter((message): message is ChatMessageEventDto =>
      message.kind === 'event' && message.type === 'chat.message');
  }

  async waitForChat(predicate: (event: ChatMessageEventDto) => boolean, label = 'chat message'): Promise<ChatMessageEventDto> {
    await vi.waitFor(() => {
      expect(this.chats().some(predicate), label).toBe(true);
    }, { timeout: 5000 });
    return this.chats().find(predicate)!;
  }

  async history(
    roomId: string,
    channel: { channel: 'public' | 'evil' } | { channel: 'direct'; peerAccountId: string },
    afterOffset = 0,
  ): Promise<ChatViewDto> {
    const response = await this.request('chat.history', { roomId, ...channel, afterOffset });
    if (!response.ok) throw new Error(`chat.history failed: ${JSON.stringify(response.error)}`);
    return response.result as ChatViewDto;
  }

  close() { this.socket.terminate(); }
}

const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => { for (const dispose of cleanup.splice(0).reverse()) await dispose(); });

async function connect(origin: string, cookie: string) {
  const socket = new WebSocket(`${origin.replace('http:', 'ws:')}/ws`, { headers: { Cookie: cookie, Origin: origin } });
  await once(socket, 'open');
  const peer = new ChatPeer(socket);
  cleanup.push(() => peer.close());
  return peer;
}

const CONFIGURATION = {
  seatCount: 5,
  script: { ...standardScript(createOfficialRegistry()), id: 'chat-integration',
    roles: standardScript(createOfficialRegistry()).roles.filter(id => !createOfficialRegistry().get(id)?.recognition?.concealsTeam) },
  times: { night: 30, chat: 120, nomination: 20, debate: 45, vote: 5 },
  rolePresets: ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'].map((role, index) => ({ seat: index + 1, role })),
};

async function boot({ start = true, seatCount = 5 } = {}) {
  const server = await createTestServer();
  if (seatCount === 7) for (const username of ['player6', 'player7']) {
    await server.services.accounts.register({ username, password: PASSWORD, email: `${username}@qq.com`, displayName: username, admission: { pluginId: 'open', credentials: {} } });
  }
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  cleanup.push(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const peers = new Map<Username, { cookie: string; accountId: string; peer: ChatPeer }>();
  let roomId = '';
  for (const username of USERNAMES) {
    if (seatCount === 5 && (username === 'player6' || username === 'player7')) continue;
    const login = await fetch(`${origin}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: PASSWORD, ...captchaInput(server) }),
    });
    expect(login.ok, `login ${username}`).toBe(true);
    const { profile } = await login.json() as { profile: AccountProfileDto };
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
    if (!roomId) {
      const created = await fetch(`${origin}/api/rooms`, {
        method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: '聊天集成', seatCount, roomKey: ROOM_KEY }),
      });
      expect(created.ok, 'create room').toBe(true);
      roomId = ((await created.json()) as { id: string }).id;
    } else {
      const joined = await fetch(`${origin}/api/rooms/${roomId}/join`, {
        method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomKey: ROOM_KEY }),
      });
      expect(joined.ok, `join ${username}`).toBe(true);
    }
    const peer = await connect(origin, cookie);
    expect((await peer.request('session.get', { roomId })).ok).toBe(true);
    if (username === 'traveler') expect((await peer.request('room.chooseStoryteller', { roomId, kind: 'human' })).ok).toBe(true);
    peers.set(username, { cookie, accountId: profile.id, peer });
    if (username.startsWith('player')) {
      expect((await peer.request('room.sit', { roomId, seat: Number(username.slice(-1)) })).ok).toBe(true);
    }
  }
  if (!start) return { origin, roomId, peers };
  const configuration = seatCount === 7 ? { ...CONFIGURATION, seatCount,
    rolePresets: [...CONFIGURATION.rolePresets, { seat: 6, role: 'monk' }, { seat: 7, role: 'soldier' }] } : CONFIGURATION;
  const started = await peers.get('traveler')!.peer.request('game.start', { roomId, configuration });
  expect(started.ok, `start game: ${JSON.stringify(started)}`).toBe(true);
  return { origin, roomId, peers };
}

async function enterFirstDay(roomId: string, peers: Awaited<ReturnType<typeof boot>>['peers']) {
    const host = peers.get('traveler')!.peer;
    for (const { peer } of peers.values()) await peer.history(roomId, { channel: 'public' });
    const snapshot = async () => {
      const result = await host.request('session.get', { roomId });
      expect(result.ok).toBe(true);
      return snapshotSchema.parse(result.ok ? result.result : undefined);
    };
    await vi.waitFor(async () => { expect((await snapshot()).game?.lifecycle).toBe('ready'); });
    expect((await host.request('game.command', { roomId, command: { type: 'enterNight' } })).ok).toBe(true);
    for (let step = 0; step < 15; step++) {
      let current = await snapshot();
      await vi.waitFor(async () => {
        current = await snapshot();
        expect(current.game?.decisions.length || (!current.game?.busy && current.game?.lifecycle === 'running')).toBeTruthy();
      });
      if (!current.game!.busy && current.game!.lifecycle === 'running') break;
      const decision = current.game!.decisions[0]!;
      const pair = decision.pairs[0];
      const answer = decision.type === 'recognition' ? true : decision.type === 'bluffs' ? decision.roles.slice(0, decision.max)
        : decision.type === 'informationPlan' ? { planId: decision.informationPlan!.plan.id, revision: decision.informationPlan!.plan.revision,
          optionId: decision.informationPlan!.plan.defaultOptionId ?? decision.informationPlan!.plan.options[0]!.id }
        : decision.type === 'choosePlayer' ? decision.candidates.slice(0, decision.min)
        : decision.type === 'information' ? decision.information!.value
        : decision.type === 'confirmation' ? { confirmed: true }
        : pair ? { type: 'twoPlayersOneRole', players: [{ seat: pair.first }, { seat: pair.second }], role: pair.roles[0] }
        : { type: decision.noneType };
      const owner = decision.ownerSeat === undefined ? host : peers.get(`player${decision.ownerSeat}` as Username)!.peer;
      expect((await owner.request('decision.answer', { roomId, decisionId: decision.id, answer })).ok).toBe(true);
    }
    expect((await host.request('game.command', { roomId, command: { type: 'enterDay' } })).ok).toBe(true);
    return snapshot;
}

describe('chat over WebSocket', () => {
  it('publishes the first-day evil group only to its members and storyteller and restores its history on reconnect', async () => {
    const { origin, roomId, peers } = await boot({ seatCount: 7 });
    const snapshot = await enterFirstDay(roomId, peers);
    await vi.waitFor(async () => { expect((await snapshot()).game?.evilChat?.members).toHaveLength(2); });
    const evil = peers.get('player4')!;
    expect((await evil.peer.request('chat.send', { roomId, channel: 'evil', body: '群内计划' })).ok).toBe(true);
    for (const name of ['traveler', 'player4', 'player5'] as const) {
      await peers.get(name)!.peer.waitForChat(event => event.payload.channel === 'evil' && event.payload.entry.body === '群内计划', `${name} receives evil chat`);
    }
    for (const name of ['player1', 'observer'] as const) {
      const peer = peers.get(name)!.peer;
      const response = await peer.request('session.get', { roomId });
      expect(response.ok && snapshotSchema.parse(response.result).game?.evilChat).toBeUndefined();
      expect(peer.chats().filter(event => event.payload.channel === 'evil')).toEqual([]);
      expect(await peer.request('chat.history', { roomId, channel: 'evil', afterOffset: 0 })).toMatchObject({ ok: false, error: { code: 'forbidden' } });
      expect(await peer.request('chat.send', { roomId, channel: 'evil', body: '越权' })).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    }
    evil.peer.close();
    const reconnected = await connect(origin, evil.cookie);
    const page = await reconnected.history(roomId, { channel: 'evil' });
    expect(page.entries.map(entry => entry.body)).toEqual(['群内计划']);
    expect((await reconnected.history(roomId, { channel: 'public' })).entries).toEqual([]);
  }, 20_000);

  it('rejects evil-group snapshots, history and sends over the network in a five-player game', async () => {
    const { roomId, peers } = await boot();
    await enterFirstDay(roomId, peers);
    for (const name of ['traveler', 'player4', 'player5'] as const) {
      const peer = peers.get(name)!.peer;
      await vi.waitFor(async () => {
        const response = await peer.request('session.get', { roomId });
        expect(response.ok && snapshotSchema.parse(response.result).game?.phase).toBe('day');
        expect(response.ok && snapshotSchema.parse(response.result).game?.evilChat).toBeUndefined();
      });
      expect(await peer.request('chat.send', { roomId, channel: 'evil', body: '不可暴露同伴' })).toMatchObject({ ok: false, error: { code: 'forbidden' } });
      expect(await peer.request('chat.history', { roomId, channel: 'evil', afterOffset: 0 })).toMatchObject({ ok: false, error: { code: 'forbidden' } });
      expect(peer.chats().some(event => event.payload.channel === 'evil')).toBe(false);
    }
  }, 20_000);

  it('allows lobby chat and keeps the history across game start', async () => {
    const { roomId, peers } = await boot({ start: false });
    const host = peers.get('traveler')!;
    const player1 = peers.get('player1')!;
    expect((await player1.peer.history(roomId, { channel: 'public' })).head).toBe(0);
    expect((await player1.peer.request('chat.send', { roomId, channel: 'public', body: 'lobby hello' })).ok).toBe(true);
    await player1.peer.waitForChat(event => event.payload.entry.body === 'lobby hello');
    expect((await host.peer.request('game.start', { roomId, configuration: CONFIGURATION })).ok).toBe(true);

    expect((await player1.peer.request('chat.send', { roomId, channel: 'public', body: 'after start' })).ok).toBe(true);
    const page = await host.peer.history(roomId, { channel: 'public' });
    expect(page.entries.map(entry => entry.body)).toEqual(['lobby hello', 'after start']);
  });
  it('delivers public chat to opted-in members and keeps direct chat between its pair', async () => {
    const { roomId, peers } = await boot();
    const host = peers.get('traveler')!;
    const player1 = peers.get('player1')!;
    const player2 = peers.get('player2')!;
    const observer = peers.get('observer')!;

    for (const member of [host, player1, player2]) {
      expect((await member.peer.history(roomId, { channel: 'public' })).head).toBe(0);
    }

    const sent = await player1.peer.request('chat.send', { roomId, channel: 'public', body: 'hello table' });
    expect(sent.ok && sent.result).toEqual({ accepted: true });
    await player2.peer.waitForChat(event => event.payload.channel === 'public' && event.payload.entry.body === 'hello table');
    await host.peer.waitForChat(event => event.payload.channel === 'public' && event.payload.entry.body === 'hello table');
    await observer.peer.request('session.get', { roomId });
    expect(observer.peer.chats()).toEqual([]);

    expect((await player1.peer.request('chat.send', {
      roomId, channel: 'direct', peerAccountId: player2.accountId, body: 'secret',
    })).ok).toBe(true);
    await player2.peer.waitForChat(event => event.payload.channel === 'direct' && event.payload.entry.body === 'secret');
    await player1.peer.waitForChat(event => event.payload.channel === 'direct' && event.payload.entry.body === 'secret');
    await host.peer.request('session.get', { roomId });
    expect(host.peer.chats().filter(event => event.payload.channel === 'direct')).toEqual([]);
    const storytellerThread = await host.peer.history(roomId, { channel: 'direct', peerAccountId: player2.accountId });
    expect(storytellerThread.head).toBe(0);
    expect(JSON.stringify(storytellerThread)).not.toContain('secret');
    expect((await host.peer.history(roomId, { channel: 'public' })).entries.map(entry => entry.body)).toEqual(['hello table']);

    expect((await observer.peer.history(roomId, { channel: 'public' })).head).toBe(1);
    expect((await observer.peer.request('chat.send', { roomId, channel: 'public', body: 'from the gallery' })).ok).toBe(true);
    await player1.peer.waitForChat(event => event.payload.entry.body === 'from the gallery');

    expect(await player1.peer.request('chat.send', {
      roomId, channel: 'direct', peerAccountId: 'ghost', body: 'x',
    })).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    expect(await player1.peer.request('chat.send', {
      roomId, channel: 'direct', peerAccountId: player1.accountId, body: 'x',
    })).toMatchObject({ ok: false, error: { code: 'invalid-request' } });
  });

  it('backfills public and direct history after a reconnect', async () => {
    const { origin, roomId, peers } = await boot();
    const player1 = peers.get('player1')!;
    const player2 = peers.get('player2')!;

    expect((await player1.peer.request('chat.send', { roomId, channel: 'public', body: 'before reconnect' })).ok).toBe(true);
    expect((await player1.peer.request('chat.send', {
      roomId, channel: 'direct', peerAccountId: player2.accountId, body: 'private before',
    })).ok).toBe(true);

    player2.peer.close();
    const reconnected = await connect(origin, player2.cookie);
    expect((await reconnected.request('session.get', { roomId })).ok).toBe(true);
    const publicPage = await reconnected.history(roomId, { channel: 'public' });
    expect(publicPage.entries.map(entry => entry.body)).toContain('before reconnect');
    const directPage = await reconnected.history(roomId, { channel: 'direct', peerAccountId: player1.accountId });
    expect(directPage.entries.map(entry => entry.body)).toContain('private before');
    expect(directPage.head).toBe(1);
  });

  it('stops delivering chat to a member whose session was revoked', async () => {
    const { origin, roomId, peers } = await boot();
    const player1 = peers.get('player1')!;
    const player2 = peers.get('player2')!;

    expect((await player1.peer.history(roomId, { channel: 'public' })).head).toBe(0);
    expect((await player2.peer.history(roomId, { channel: 'public' })).head).toBe(0);
    expect((await player1.peer.request('chat.send', { roomId, channel: 'public', body: 'before logout' })).ok).toBe(true);
    await player2.peer.waitForChat(event => event.payload.entry.body === 'before logout', 'before logout');

    const logout = await fetch(`${origin}/api/auth/logout`, { method: 'POST', headers: { Cookie: player2.cookie } });
    expect(logout.ok).toBe(true);

    expect((await player1.peer.request('chat.send', { roomId, channel: 'public', body: 'after logout' })).ok).toBe(true);
    await player1.peer.waitForChat(event => event.payload.entry.body === 'after logout', 'after logout');
    await vi.waitFor(() => expect(player2.peer.socket.readyState).toBe(WebSocket.CLOSED));
    expect(player2.peer.chats().some(event => event.payload.entry.body === 'after logout')).toBe(false);
  });

  it('keeps chat writable after settlement and drops it with the room', async () => {
    const { roomId, peers } = await boot();
    const host = peers.get('traveler')!;
    const player1 = peers.get('player1')!;
    const player2 = peers.get('player2')!;
    expect((await player1.peer.history(roomId, { channel: 'public' })).head).toBe(0);

    const ended = await host.peer.request('game.command', {
      roomId, command: { type: 'forceEnd', winner: 'good', reason: '结算聊天' },
    });
    expect(ended.ok, JSON.stringify(ended)).toBe(true);
    expect((await player1.peer.request('chat.send', { roomId, channel: 'public', body: 'after the verdict' })).ok).toBe(true);
    await player1.peer.waitForChat(event => event.payload.entry.body === 'after the verdict');
    expect((await player2.peer.history(roomId, { channel: 'public' })).entries.map(entry => entry.body))
      .toContain('after the verdict');

    expect((await host.peer.request('room.close', { roomId })).ok).toBe(true);
    expect(await player1.peer.request('chat.send', { roomId, channel: 'public', body: 'too late' }))
      .toMatchObject({ ok: false, error: { code: 'room-not-found' } });
  });
});
