import { randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { PROTOCOL_VERSION, liveClientRequestSchema as clientRequestSchema, liveServerMessageSchema as serverMessageSchema, type LiveClientRequest as ClientRequest, type LiveDecisionDto, type LiveSnapshotDto, type LiveServerResponse as ServerResponse } from '@ticktale/protocol';
import { createLiveServer } from '../src/live-server.js';
import { createScriptedStoryteller } from '@ticktale/storyteller';

class BrowserPeer {
  readonly events = new EventEmitter();
  readonly pending = new Map<string, (response: ServerResponse) => void>();
  latest: LiveSnapshotDto | undefined;
  constructor(readonly socket: WebSocket) {
    socket.on('message', data => {
      const message = serverMessageSchema.parse(JSON.parse(data.toString()));
      if (message.kind === 'response') {
        this.pending.get(message.requestId)?.(message);
        this.pending.delete(message.requestId);
        if (message.ok && 'game' in message.result) this.latest = message.result;
      } else if (message.type === 'session.updated') this.latest = message.payload;
      this.events.emit('change');
    });
  }
  async request(type: ClientRequest['type'], payload: unknown, requestId: string = randomUUID()): Promise<ServerResponse> {
    const request = clientRequestSchema.parse({ version: PROTOCOL_VERSION, kind: 'request', type, payload, requestId });
    const response = new Promise<ServerResponse>((resolve, reject) => {
      const timeout = setTimeout(() => { this.pending.delete(requestId); reject(new Error(`No response to ${type}`)); }, 5000);
      this.pending.set(requestId, value => { clearTimeout(timeout); resolve(value); });
    });
    this.socket.send(JSON.stringify(request));
    return response;
  }
  async snapshot(predicate: (snapshot: LiveSnapshotDto) => boolean, label = 'snapshot'): Promise<LiveSnapshotDto> {
    if (this.latest && predicate(this.latest)) return this.latest;
    return new Promise<LiveSnapshotDto>((resolve, reject) => {
      const changed = () => {
        if (this.latest && predicate(this.latest)) { cleanup(); resolve(this.latest); }
      };
      const timeout = setTimeout(() => { cleanup(); reject(new Error(`Timed out waiting for ${label}: ${JSON.stringify(this.latest)}`)); }, 8000);
      const cleanup = () => { clearTimeout(timeout); this.events.off('change', changed); };
      this.events.on('change', changed);
      changed();
    });
  }
  close() { this.socket.terminate(); }
}

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => { for (const dispose of cleanup.splice(0).reverse()) await dispose(); });

describe('minimal real HTTP + WebSocket game', () => {
  it('switches a suspended game to a server script through authenticated WS and restores human control', async () => {
    const server = createLiveServer({ storyteller: () => createScriptedStoryteller({ steps: Array.from({ length: 4 }, () => ({
      type: 'freeform' as const, answer: (question: import('@ticktale/core').StorytellerQuestion) => {
        if (question.type !== 'freeform') throw new Error('Expected information question');
        if (question.form?.type === 'bluffs') return question.form.roles.slice(0, 3).map(role => role.id);
        if (question.form?.type === 'pairInformation') {
          const pair = question.form.pairs[0];
          return pair ? { type: 'twoPlayersOneRole', players: [{ seat: pair.first }, { seat: pair.second }], role: pair.roles[0] }
            : { type: question.form.noneType };
        }
        throw new Error('Unsupported information form');
      },
    })) }) });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    cleanup.push(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const peers: BrowserPeer[] = [];
    cleanup.push(async () => { for (const peer of peers) peer.close(); });
    let roomId = '';
    for (const username of ['traveler', 'player1', 'player2', 'player3', 'player4', 'player5']) {
      const login = await fetch(origin + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'Ticktale2026' }) });
      const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
      if (!roomId) {
        const room = await fetch(origin + '/api/rooms', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: '脚本裁决', seatCount: 5 }) });
        roomId = ((await room.json()) as { id: string }).id;
      } else await fetch(`${origin}/api/rooms/${roomId}/join`, { method: 'POST', headers: { Cookie: cookie }, body: '{}' });
      const socket = new WebSocket(origin.replace('http:', 'ws:') + '/ws', { headers: { Cookie: cookie, Origin: origin } });
      await once(socket, 'open');
      const peer = new BrowserPeer(socket); peers.push(peer);
      expect((await peer.request('session.get', { roomId })).ok).toBe(true);
      if (peers.length > 1) expect((await peer.request('room.sit', { roomId, seat: peers.length - 1 })).ok).toBe(true);
    }
    const host = peers[0]!;
    expect((await host.request('game.start', { roomId, seats: ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'].map((role, i) => ({ seat: i + 1, role })) })).ok).toBe(true);
    await host.snapshot(snapshot => snapshot.game?.decisions[0]?.type === 'bluffs');
    expect((await peers[1]!.request('storyteller.control', { roomId, mode: 'automated' })).ok).toBe(false);
    expect((await host.request('storyteller.control', { roomId, mode: 'automated' })).ok).toBe(true);
    await host.snapshot(snapshot => snapshot.game?.decisions[0]?.ownerSeat === 4);
    const player = await peers[4]!.snapshot(snapshot => snapshot.game?.decisions[0]?.ownerSeat === 4);
    expect(player.game).not.toHaveProperty('storytellerControl');
    expect(player.game!.decisions[0]!.canAnswer).toBe(true);
    expect((await peers[4]!.request('decision.answer', { roomId, decisionId: player.game!.decisions[0]!.id, answer: [{ seat: 1 }] })).ok).toBe(true);
    const completed = await host.snapshot(snapshot => snapshot.game?.lifecycle === 'running' && !snapshot.game.busy, 'scripted first night');
    expect(completed.game!.decisions).toHaveLength(0);
    expect(completed.game!.storytellerControl?.status).toBe('idle');
    expect((await host.request('storyteller.control', { roomId, mode: 'human' })).ok).toBe(true);
    await host.snapshot(snapshot => snapshot.game?.storytellerControl?.mode === 'human');
  });
  it('offers six distinct seeded demo accounts through the ordinary Cookie login', async () => {
    const server = createLiveServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    cleanup.push(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const ids = new Set<string>();
    for (const username of ['traveler', 'player1', 'player2', 'player3', 'player4', 'player5']) {
      const response = await fetch(origin + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: 'Ticktale2026' }) });
      expect(response.status).toBe(200);
      const login = await response.json() as { profile: { id: string; username: string } };
      expect(login.profile.username).toBe(username);
      ids.add(login.profile.id);
      expect(response.headers.get('set-cookie')).toContain('HttpOnly');
    }
    expect(ids.size).toBe(6);
  });
  it('replaces sessions from other browsers while keeping same-browser tabs signed in', async () => {
    const server = createLiveServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    cleanup.push(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const login = (browserId: string) => fetch(origin + '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'player1', password: 'Ticktale2026', browserId }),
    });
    const cookieOf = (response: Response) => response.headers.get('set-cookie')!.split(';')[0]!;
    const me = (cookie: string) => fetch(origin + '/api/auth/me', { headers: { Cookie: cookie } });
    const browserA = 'browser-a-0000000000';
    const browserB = 'browser-b-0000000000';

    const firstTab = cookieOf(await login(browserA));
    const secondTab = cookieOf(await login(browserA));
    expect((await me(firstTab)).status).toBe(200);
    expect((await me(secondTab)).status).toBe(200);

    const otherBrowser = cookieOf(await login(browserB));
    for (const cookie of [firstTab, secondTab]) {
      const replaced = await me(cookie);
      expect(replaced.status).toBe(401);
      expect(await replaced.json()).toMatchObject({ error: { code: 'session-replaced', message: '账号已在其他地方登录，请重新登录' } });
    }
    expect((await me(otherBrowser)).status).toBe(200);
  });
  it('closes account registration and keeps seeded accounts as the only entry', async () => {
    const server = createLiveServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    cleanup.push(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const credentials = { username: 'newcomer', password: 'A long passphrase 2026' };
    const registration = await fetch(origin + '/api/auth/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...credentials, email: 'newcomer@qq.com', displayName: '新来者' }),
    });
    expect(registration.status).toBe(403);
    expect(await registration.json()).toMatchObject({ error: { code: 'forbidden', message: '注册已关闭，请使用预置演示账号登录' } });
    const login = await fetch(origin + '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(credentials),
    });
    expect(login.status).toBe(401);
  });
  it('edits the display name and avatar through the authenticated account endpoints', async () => {
    const server = createLiveServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    cleanup.push(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const login = await fetch(origin + '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'player1', password: 'Ticktale2026' }),
    });
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
    const send = (path: string, method: string, body: unknown) => fetch(origin + path, {
      method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });

    const renamed = await send('/api/accounts/me', 'PATCH', { displayName: '新昵称' });
    expect(renamed.status).toBe(200);
    expect(await renamed.json()).toMatchObject({ username: 'player1', email: 'player1@demo.invalid', displayName: '新昵称', avatar: null });
    expect(await (await fetch(origin + '/api/auth/me', { headers: { Cookie: cookie } })).json()).toMatchObject({ displayName: '新昵称' });

    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const uploaded = await send('/api/accounts/me/avatar', 'POST', { avatar: png });
    expect(uploaded.status).toBe(200);
    expect(await uploaded.json()).toMatchObject({ displayName: '新昵称', avatar: png });

    const blank = await send('/api/accounts/me', 'PATCH', { displayName: '   ' });
    expect(blank.status).toBe(400);
    expect(await blank.json()).toMatchObject({ error: { code: 'invalid-display-name' } });
    const corrupt = await send('/api/accounts/me/avatar', 'POST', { avatar: 'data:image/png;base64,AAAA' });
    expect(corrupt.status).toBe(400);
    expect(await corrupt.json()).toMatchObject({ error: { code: 'invalid-avatar' } });

    const anonymous = await fetch(origin + '/api/accounts/me', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ displayName: '匿名' }),
    });
    expect(anonymous.status).toBe(401);
  });
  it('authenticates six identities, resumes decisions, isolates truth and completes voting/execution', async () => {
    const server = createLiveServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    cleanup.push(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const wsUrl = origin.replace('http:', 'ws:') + '/ws';
    const cookies: string[] = [];
    const peers: BrowserPeer[] = [];
    cleanup.push(async () => { for (const peer of peers) peer.close(); });
    const http = (path: string, cookie?: string, body?: unknown, headers: Record<string, string> = {}) => fetch(origin + path, {
      method: body === undefined ? 'GET' : 'POST', headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    for (const username of ['traveler', 'player1', 'player2', 'player3', 'player4', 'player5']) {
      const loggedIn = await http('/api/auth/login', undefined, { username, password: 'Ticktale2026' });
      expect(loggedIn.status).toBe(200);
      const header = loggedIn.headers.get('set-cookie')!;
      expect(header).toContain('HttpOnly'); expect(header).toContain('SameSite=Strict');
      const login = await loggedIn.json() as Record<string, unknown>;
      expect(login).not.toHaveProperty('token');
      cookies.push(header.split(';')[0]!);
    }
    expect((await http('/api/auth/me')).status).toBe(401);
    expect((await http('/api/rooms', cookies[0], { title: '被拒绝' }, { Origin: 'https://evil.example' })).status).toBe(403);
    expect((await http('/api/rooms', cookies[0], { title: '未知字段', storytellerId: 'spoof' })).status).toBe(400);
    expect((await http('/api/rooms', cookies[0], { title: 'x'.repeat(17 * 1024) })).status).toBe(413);
    const created = await http('/api/rooms', cookies[0], { title: '真实联机验收', seatCount: 5 });
    expect(created.status).toBe(201);
    const room = await created.json() as { id: string };
    for (let index = 1; index < 6; index++) expect((await http(`/api/rooms/${room.id}/join`, cookies[index], {})).status).toBe(200);

    const connect = async (index: number): Promise<BrowserPeer> => {
      const socket = new WebSocket(wsUrl, { headers: { Cookie: cookies[index]!, Origin: origin } });
      await once(socket, 'open');
      const peer = new BrowserPeer(socket); peers.push(peer);
      expect((await peer.request('session.get', { roomId: room.id })).ok).toBe(true);
      return peer;
    };
    let host = await connect(0);
    const players: BrowserPeer[] = [];
    for (let index = 1; index < 6; index++) {
      const peer = await connect(index); players.push(peer);
      expect((await peer.request('room.sit', { roomId: room.id, seat: index })).ok).toBe(true);
    }
    const seats = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'].map((role, index) => ({ seat: index + 1, role }));
    const startId = 'start-once';
    expect((await players[0]!.request('game.start', { roomId: room.id, seats })).ok).toBe(false);
    expect((await host.request('game.start', { roomId: room.id, seats }, startId)).ok).toBe(true);
    const starting = await host.snapshot(snapshot => !!snapshot.game?.decisions.length, 'first-night decision');
    expect(starting.room.status).toBe('starting');
    expect((await host.request('game.start', { roomId: room.id, seats })).ok).toBe(false); // a fresh id must reject before the blocked room queue
    expect((await host.request('room.stand', { roomId: room.id })).ok).toBe(false); // rejects immediately while engine writer waits
    const pendingId = starting.game!.decisions[0]!.id;
    host.close();
    host = await connect(0);
    expect((await host.snapshot(snapshot => snapshot.game?.decisions.some(decision => decision.id === pendingId) === true)).game!.decisions).not.toHaveLength(0);
    expect((await host.request('game.start', { roomId: room.id, seats }, startId)).ok).toBe(true);
    const reused = await host.request('game.start', { roomId: room.id }, startId);
    expect(reused.ok).toBe(false);
    if (!reused.ok) expect(reused.error.code).toBe('invalid-request');

    const answerDecision = async (decision: LiveDecisionDto, killSeat = 1) => {
      let answer: unknown;
      if (decision.type === 'bluffs') answer = decision.roles.slice(0, 3);
      else if (decision.type === 'pairInformation') {
        const pair = decision.pairs[0];
        answer = pair ? { type: 'twoPlayersOneRole', players: [{ seat: pair.first }, { seat: pair.second }], role: pair.roles[0] }
          : { type: decision.noneType };
      } else if (decision.type === 'choosePlayer') answer = [{ seat: decision.ownerSeat === 4 ? 4 : killSeat }];
      else throw new Error(`Unsupported live decision ${decision.type}`);
      const owner = decision.ownerSeat === undefined ? host : players[decision.ownerSeat - 1]!;
      await owner.snapshot(snapshot => snapshot.game?.decisions.some(candidate => candidate.id === decision.id && candidate.canAnswer) === true);
      if (decision.ownerSeat === 4) {
        // Setup recognition must arrive before the Poisoner is asked to act,
        // while the engine is still waiting inside its first-night command.
        const recognized = await owner.snapshot(snapshot => snapshot.game?.log.some(entry => entry.data.type === 'evilRecognition') === true, 'recognition before poison choice');
        const information = recognized.game!.log.find(entry => entry.data.type === 'evilRecognition')!;
        expect(information.data).not.toHaveProperty('bluffs');
      }
      const forbidden = await players[1]!.request('decision.answer', { roomId: room.id, decisionId: decision.id, answer });
      expect(forbidden.ok).toBe(false);
      const requestId = randomUUID();
      expect((await owner.request('decision.answer', { roomId: room.id, decisionId: decision.id, answer }, requestId)).ok).toBe(true);
      expect((await owner.request('decision.answer', { roomId: room.id, decisionId: decision.id, answer }, requestId)).ok).toBe(true);
      await host.snapshot(snapshot => !snapshot.game?.decisions.some(candidate => candidate.id === decision.id), 'decision completion');
    };
    const finishNight = async (day: number) => {
      for (let guard = 0; guard < 15; guard++) {
        const current = await host.snapshot(snapshot => !!snapshot.game && (snapshot.game.decisions.length > 0 || (!snapshot.game.busy && snapshot.game.lifecycle === 'running' && snapshot.game.dayNumber === day)));
        if (!current.game!.busy && current.game!.dayNumber === day) return current;
        await answerDecision(current.game!.decisions[0]!);
      }
      throw new Error('Night did not finish');
    };
    await finishNight(0);
    const player = await players[0]!.snapshot(snapshot => snapshot.game?.lifecycle === 'running' && snapshot.game.busy === false);
    expect(player.game!.self).toMatchObject({ seat: 1, role: 'washerwoman' });
    expect(player.game!.players.every(seat => seat.role === undefined)).toBe(true);
    expect(player.game!.log.some(entry => JSON.stringify(entry.data).includes('evilRecognition'))).toBe(false);
    const evil = await players[4]!.snapshot(snapshot => snapshot.game?.busy === false && snapshot.game.log.some(entry => JSON.stringify(entry.data).includes('evilRecognition')) === true);
    expect(JSON.stringify(evil.game!.log)).toContain('bluffs');
    expect((await players[0]!.request('game.command', { roomId: room.id, command: { type: 'enterDay' } })).ok).toBe(false);
    expect((await host.request('game.command', { roomId: room.id, command: { type: 'enterDay' } })).ok).toBe(true);
    await host.snapshot(snapshot => snapshot.game?.phase === 'day' && !snapshot.game.busy);
    expect((await host.request('game.command', { roomId: room.id, command: { type: 'enterNight' } })).ok).toBe(false);
    expect((await host.request('game.command', { roomId: room.id, command: { type: 'nominations' } })).ok).toBe(true);
    expect((await host.request('game.command', { roomId: room.id, command: { type: 'endNominations' } })).ok).toBe(true);
    expect((await host.request('game.command', { roomId: room.id, command: { type: 'execute' } })).ok).toBe(true);
    await host.snapshot(snapshot => snapshot.game?.executionResolved === true && !snapshot.game.busy);
    expect((await host.request('game.command', { roomId: room.id, command: { type: 'enterNight' } })).ok).toBe(true);
    await host.snapshot(snapshot => snapshot.game?.phase === 'night' || snapshot.game?.operation === 'enterNight');
    await finishNight(1);
    const hidden = await players[0]!.request('session.get', { roomId: room.id });
    expect(hidden.ok).toBe(true);
    if (!hidden.ok || !('game' in hidden.result)) throw new Error('Missing hidden-life projection');
    expect(hidden.result.game!.players.find(seat => seat.seat === 1)!.alive).toBe(true);
    expect(hidden.result.game!.players.find(seat => seat.seat === 1)!.deadVoteAvailable).toBeUndefined();
    expect((await host.request('game.command', { roomId: room.id, command: { type: 'enterDay' } })).ok).toBe(true);
    await players[0]!.snapshot(snapshot => snapshot.game?.phase === 'day' && snapshot.game.dayNumber === 2 && snapshot.game.players[0]!.alive === false);
    // A new socket sees the entire filtered history, identity and announced life.
    players[0]!.close(); players[0] = await connect(1);
    expect(players[0]!.latest!.game!.players[0]!.deadVoteAvailable).toBe(true);
    expect(players[0]!.latest!.game!.self!.role).toBe('washerwoman');
    expect((await host.request('game.command', { roomId: room.id, command: { type: 'nominations' } })).ok).toBe(true);
    expect((await players[2]!.request('game.command', { roomId: room.id, command: { type: 'nominate', nominee: 5 } })).ok).toBe(true);
    const debate = await host.snapshot(snapshot => snapshot.game?.dayStage === 'debate', 'nomination discussion');
    expect(debate.game!.pendingNomination).toEqual({ nominator: 3, nominee: 5 });
    expect(debate.game!.voting).toBeNull();
    expect((await players[2]!.request('game.command', { roomId: room.id, command: { type: 'startVote' } })).ok).toBe(false);
    expect((await host.request('game.command', { roomId: room.id, command: { type: 'startVote' } })).ok).toBe(true);
    const vote = await host.snapshot(snapshot => snapshot.game?.voting?.order.length === 5, 'voting');
    expect(vote.game!.voting!.order).toEqual([1, 2, 3, 4, 5]);
    const voteId = vote.game!.voting!.id;
    for (const peer of players) expect((await peer.request('vote.set', { roomId: room.id, voteId, raised: true, useDeadVote: true })).ok).toBe(true);
    for (let cursor = 0; cursor < 5; cursor++) {
      expect((await host.request('vote.advance', { roomId: room.id, voteId })).ok).toBe(true);
      if (cursor < 4) await host.snapshot(snapshot => snapshot.game?.voting?.cursor === cursor + 1);
    }
    await host.snapshot(snapshot => snapshot.game?.pendingExecution === 5 && !snapshot.game.busy);
    const consumed = await players[0]!.request('session.get', { roomId: room.id });
    expect(consumed.ok && 'game' in consumed.result && consumed.result.game?.players[0]!.deadVoteAvailable).toBe(false);
    expect((await players[0]!.request('vote.set', { roomId: room.id, voteId, raised: true, useDeadVote: true })).ok).toBe(false);
    expect((await host.request('game.command', { roomId: room.id, command: { type: 'endNominations' } })).ok).toBe(true);
    expect((await host.request('game.command', { roomId: room.id, command: { type: 'execute' } })).ok).toBe(true);
    const ended = await players[0]!.snapshot(snapshot => snapshot.game?.lifecycle === 'ended', 'good victory');
    expect(ended.room.status).toBe('finished'); expect(ended.game!.verdict!.winner).toBe('good');
    expect(ended.game!.players.find(seat => seat.seat === 5)!.role).toBe('imp');
    const logout = await http('/api/auth/logout', cookies[1], {});
    expect(logout.status).toBe(200);
    expect((await http('/api/auth/me', cookies[1])).status).toBe(401);
    const closed = once(players[0]!.socket, 'close');
    players[0]!.socket.send(JSON.stringify({ version: PROTOCOL_VERSION, kind: 'request', requestId: randomUUID(), type: 'session.get', payload: { roomId: room.id } }));
    await closed;
  }, 30_000);
});
