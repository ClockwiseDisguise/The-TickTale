import { randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { PROTOCOL_VERSION, clientRequestSchema, serverMessageSchema, type ClientRequest, type DecisionDto, type JournalPageDto, type SnapshotDto, type ServerResponse } from '@ticktale/protocol';
import { createTestServer, captchaInput, PASSWORD, ROOM_KEY } from '../support/server-fixture.js';
import { type JournalEntry, createDecisionGateway } from '@ticktale/core';
import { createOfficialRegistry, fortuneTeller } from '@ticktale/characters';
import { createScriptedStoryteller } from '../support/scripted-storyteller.js';
import { standardScript } from '../../src/application/rooms/roles.js';

function testSetup(roles: readonly string[] = ['fortuneteller', 'soldier', 'empath', 'poisoner', 'imp']) {
  return { seatCount: 5, script: standardScript(createOfficialRegistry()),
    times: { night: 45, chat: 300, nomination: 30, debate: 60, vote: 5 },
    rolePresets: roles.map((role, i) => ({ seat: i + 1, role })) };
}

class BrowserPeer {
  readonly events = new EventEmitter();
  readonly pending = new Map<string, (response: ServerResponse) => void>();
  readonly failures: unknown[] = [];
  latest: SnapshotDto | undefined;
  constructor(readonly socket: WebSocket) {
    socket.on('message', data => {
      const message = serverMessageSchema.parse(JSON.parse(data.toString()));
      if (message.kind === 'response') {
        this.pending.get(message.requestId)?.(message);
        this.pending.delete(message.requestId);
        if (message.ok && 'game' in message.result) this.latest = message.result;
      } else if (message.type === 'session.updated') this.latest = message.payload;
      else if (message.type === 'operation.failed') this.failures.push(message);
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
  async snapshot(predicate: (snapshot: SnapshotDto) => boolean, label = 'snapshot'): Promise<SnapshotDto> {
    if (this.latest && predicate(this.latest)) return this.latest;
    return new Promise<SnapshotDto>((resolve, reject) => {
      const changed = () => {
        if (this.latest && predicate(this.latest)) { cleanup(); resolve(this.latest); }
      };
      const timeout = setTimeout(() => { cleanup(); reject(new Error(`Timed out waiting for ${label}: ${JSON.stringify(this.latest)}`)); }, 8000);
      const cleanup = () => { clearTimeout(timeout); this.events.off('change', changed); };
      this.events.on('change', changed);
      changed();
    });
  }
  /** 快照只报 journalHead；测试需要内容时按送达顺序拉完整日志。 */
  async logs(roomId: string): Promise<JournalEntry[]> {
    const entries: JournalEntry[] = [];
    let afterOffset = 0;
    for (;;) {
      const response = await this.request('session.journal', { roomId, afterOffset, epoch: this.latest?.game?.journalEpoch ?? 'bootstrap' });
      if (!response.ok) throw new Error('Failed to read game log');
      const page = response.result as JournalPageDto;
      entries.push(...page.entries);
      afterOffset += page.entries.length;
      if (!page.hasMore) return entries;
    }
  }
  async waitForLog(roomId: string, predicate: (entries: readonly JournalEntry[]) => boolean, label = 'log entry'): Promise<JournalEntry[]> {
    const deadline = Date.now() + 8000;
    for (;;) {
      const entries = await this.logs(roomId);
      if (predicate(entries)) return entries;
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(entries)}`);
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
  close() { this.socket.terminate(); }
}

const cleanup: (() => Promise<void>)[] = [];
it('revalidates Spy capability on real WS replay, reconnect, finish and membership loss', async () => {
  const { peers, host, roomId, origin, cookies } = await preparedRoom();
  const roles = ['mayor', 'soldier', 'virgin', 'spy', 'imp'];
  const configuration = { seatCount: 5, script: standardScript(createOfficialRegistry()),
    times: { night: 30, chat: 120, nomination: 20, debate: 45, vote: 5 },
    rolePresets: roles.map((role,i)=>({seat:i+1,role})) };
  expect((await host.request('room.setVisibility',{roomId,visibility:'public'})).ok).toBe(true);
  expect((await host.request('game.start',{roomId,configuration})).ok).toBe(true);
  await host.snapshot(s=>s.game?.lifecycle==='ready'&&!s.game.busy);
  expect((await host.request('game.command',{roomId,command:{type:'enterNight'}})).ok).toBe(true);
  for(let i=0;i<(roles.length>=7?3:0);i++) {
    const current=await host.snapshot(s=>!!s.game?.decisions.length);
    const decision=current.game!.decisions[0]!;
    expect(['recognition','bluffs']).toContain(decision.type);
    expect((await host.request('decision.answer',{roomId,decisionId:decision.id,answer:decision.type==='bluffs'?decision.roles.slice(0,3):true})).ok).toBe(true);
    await host.snapshot(s=>!s.game?.decisions.some(d=>d.id===decision.id));
  }
  const approval=await host.snapshot(s=>s.game?.decisions[0]?.type==='grimoire');
  const spy=peers[4]!;
  const awaiting=await spy.snapshot(s=>s.game?.grimoire?.state==='awaiting');
  expect(awaiting.game!.players.every(p=>p.role===undefined&&p.poisoned===undefined)).toBe(true);
  expect(awaiting.game!.grimoire?.players).toBeUndefined();
  const decision=approval.game!.decisions[0]!;
  expect((await host.request('decision.answer',{roomId,decisionId:decision.id,answer:{confirmed:true}},'approve-spy')).ok).toBe(true);
  const ready=await spy.snapshot(s=>s.game?.grimoire?.state==='ready');
  expect(ready.game!.grimoire?.players).toBeUndefined();
  const grantId=ready.game!.grimoire!.id!;
  expect((await peers[1]!.request('grimoire.open',{roomId,grantId})).ok).toBe(false);
  expect((await peers[6]!.request('grimoire.open',{roomId,grantId})).ok).toBe(false);
  expect(await spy.request('grimoire.open',{roomId,grantId},'open-spy')).toMatchObject({ok:true,result:{accepted:true}});
  const viewing=await spy.snapshot(s=>s.game?.grimoire?.state==='viewing');
  expect(viewing.game!.grimoire!.players!.map(p=>p.role)).toEqual(roles);
  expect(viewing.game!.self!.role).toBe('spy');
  const secretRead=await spy.request('session.get',{roomId},'secret-read');
  expect(secretRead.ok && (secretRead.result as SnapshotDto).game?.grimoire?.players).toHaveLength(5);
  expect((await spy.request('game.command',{roomId,command:{type:'storytellerKill',target:1}})).ok).toBe(false);
  const socket=new WebSocket(origin.replace('http:','ws:')+'/ws',{headers:{Cookie:cookies[4]!,Origin:origin}});
  await once(socket,'open'); const restored=new BrowserPeer(socket); peers.push(restored);
  expect((await restored.request('session.get',{roomId})).ok).toBe(true);
  expect(restored.latest?.game?.grimoire?.players).toHaveLength(5);
  expect((await spy.request('grimoire.close',{roomId,grantId})).ok).toBe(true);
  const collapsed=await spy.request('session.get',{roomId},'secret-read');
  expect(collapsed.ok && (collapsed.result as SnapshotDto).game?.grimoire?.players).toBeUndefined();
  expect((await spy.request('grimoire.open',{roomId,grantId},'open-spy')).ok).toBe(true);
  expect((await spy.request('grimoire.finish',{roomId,grantId})).ok).toBe(true);
  await host.snapshot(s=>!s.game?.busy);
  expect((await spy.request('grimoire.open',{roomId,grantId},'open-spy')).ok).toBe(false);
  const stale=await spy.request('session.get',{roomId},'secret-read');
  expect(stale.ok && (stale.result as SnapshotDto).game?.grimoire).toBeUndefined();
  expect((await spy.logs(roomId)).some(e=>JSON.stringify(e).includes('\"players\"'))).toBe(false);
  expect((await host.request('game.command',{roomId,command:{type:'forceEnd',winner:'good',reason:'test'}})).ok).toBe(true);
  await host.snapshot(s=>s.room.status==='finished');
  expect((await host.request('room.close',{roomId})).ok).toBe(true);
  expect((await restored.request('session.get',{roomId},'secret-read')).ok).toBe(false);
  expect((await restored.request('grimoire.open',{roomId,grantId},'open-spy')).ok).toBe(false);
},30000);
afterEach(async () => { for (const dispose of cleanup.splice(0).reverse()) await dispose(); });

describe('minimal real HTTP + WebSocket game', () => {
  it('switches a suspended game to a server script through authenticated WS and restores human control', async () => {
    const server = await createTestServer({ storyteller: () => createScriptedStoryteller({ steps: Array.from({ length: 7 }, () => ({
      type: 'freeform' as const, answer: (question: import('@ticktale/core').StorytellerQuestion) => {
        if (question.type !== 'freeform') throw new Error('Expected information question');
        if (question.form?.type === 'confirmation') return { confirmed: true };
        if (question.form?.type === 'information') return question.form.value;
        if (question.form?.type === 'recognition') return true;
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
      const login = await fetch(origin + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: PASSWORD, ...captchaInput(server) }) });
      const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
      if (!roomId) {
        const room = await fetch(origin + '/api/rooms', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: '脚本裁决', seatCount: 5, roomKey: ROOM_KEY }) });
        roomId = ((await room.json()) as { id: string }).id;
      } else await fetch(`${origin}/api/rooms/${roomId}/join`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ roomKey: ROOM_KEY }) });
      const socket = new WebSocket(origin.replace('http:', 'ws:') + '/ws', { headers: { Cookie: cookie, Origin: origin } });
      await once(socket, 'open');
      const peer = new BrowserPeer(socket); peers.push(peer);
      const joined = await peer.request('session.get', { roomId });
      expect(joined.ok, JSON.stringify(joined)).toBe(true);
      if (peers.length === 1) expect((await peer.request('room.chooseStoryteller', { roomId, kind: 'human' })).ok).toBe(true);
      if (peers.length > 1) expect((await peer.request('room.sit', { roomId, seat: peers.length - 1 })).ok).toBe(true);
    }
    const host = peers[0]!;
    expect((await host.request('room.setTime', { roomId, key: 'night', value: 30 })).ok).toBe(true);
    expect((await host.request('room.setTime', { roomId, key: 'chat', value: 120 })).ok).toBe(true);
    expect((await peers[1]!.request('room.setTime', { roomId, key: 'chat', value: 180 })).ok).toBe(false);
    const sharedSetup = await peers[1]!.snapshot(snapshot => snapshot.setup.times?.chat === 120);
    expect(sharedSetup.configuration).toBeUndefined();
    expect(sharedSetup.setup).not.toHaveProperty('distribution');
    expect(sharedSetup.setup.script).toBeNull();
    const configuration = { seatCount: 5, script: { ...standardScript(createOfficialRegistry()), id: 'local-tb' },
      times: { night: 30, chat: 120, nomination: 20, debate: 45, vote: 5 },
      rolePresets: ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'].map((role, i) => ({ seat: i + 1, role })),
    };
    expect((await host.request('game.start', { roomId, configuration: { ...configuration, rolePresets: configuration.rolePresets.map(preset => ({ ...preset, role: 'imp' })) } })).ok).toBe(false);
    expect((await peers[1]!.request('game.start', { roomId, configuration })).ok).toBe(false);
    const unchanged = await host.request('session.get', { roomId });
    expect(unchanged.ok && (unchanged.result as SnapshotDto).configuration?.rolePresets).toEqual([]);
    expect((await host.request('game.start', { roomId, configuration })).ok).toBe(true);
    const dealt = await host.snapshot(snapshot => snapshot.game?.lifecycle === 'ready' && !snapshot.game.busy);
    expect(dealt.setup.script?.id).toBe('local-tb');
    expect(dealt.setup.times).toEqual(configuration.times);
    expect(dealt.game?.players.map(player => player.role)).toEqual(configuration.rolePresets.map(preset => preset.role));
    expect((await host.request('game.command', { roomId, command: { type: 'enterNight' } })).ok).toBe(true);
    await host.snapshot(snapshot => snapshot.game?.decisions[0]?.type === 'recognition');
    expect((await peers[1]!.request('storyteller.control', { roomId, mode: 'automated' })).ok).toBe(false);
    expect((await host.request('storyteller.control', { roomId, mode: 'automated' })).ok).toBe(true);
    await host.snapshot(snapshot => snapshot.game?.decisions[0]?.ownerSeat === 4);
    const player = await peers[4]!.snapshot(snapshot => snapshot.game?.decisions[0]?.ownerSeat === 4);
    expect(player.game!.decisions[0]!.deadline! - player.serverTime).toBeGreaterThan(25_000);
    expect(player.game!.decisions[0]!.deadline! - player.serverTime).toBeLessThanOrEqual(30_000);
    expect(player.game).not.toHaveProperty('storytellerControl');
    expect(player.game!.decisions[0]!.canAnswer).toBe(true);
    expect((await peers[4]!.request('decision.answer', { roomId, decisionId: player.game!.decisions[0]!.id, answer: [{ seat: 1 }] })).ok).toBe(true);
    const completed = await host.snapshot(snapshot => snapshot.game?.lifecycle === 'running' && !snapshot.game.busy, 'scripted first night');
    expect(completed.game!.decisions).toHaveLength(0);
    expect(completed.game!.storytellerControl?.status).toBe('idle');
    expect((await host.request('storyteller.control', { roomId, mode: 'human' })).ok).toBe(true);
    await host.snapshot(snapshot => snapshot.game?.storytellerControl?.mode === 'human');
  });
  it('uses injected account services for six identities through ordinary captcha login', async () => {
    const server = await createTestServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    cleanup.push(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const ids = new Set<string>();
    for (const username of ['traveler', 'player1', 'player2', 'player3', 'player4', 'player5']) {
      const response = await fetch(origin + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: PASSWORD, ...captchaInput(server) }) });
      expect(response.status).toBe(200);
      const login = await response.json() as { profile: { id: string; username: string } };
      expect(login.profile.username).toBe(username);
      ids.add(login.profile.id);
      expect(response.headers.get('set-cookie')).toContain('HttpOnly');
    }
    expect(ids.size).toBe(6);
  });
  it('projects an uploaded account avatar into room membership snapshots', async () => {
    const server = await createTestServer();
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    cleanup.push(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const login = await fetch(origin + '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'traveler', password: PASSWORD, ...captchaInput(server) }),
    });
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
    const avatar = `data:image/png;base64,${Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00,
    ]).toString('base64')}`;
    const uploaded = await fetch(origin + '/api/accounts/me/avatar', {
      method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ avatar }),
    });
    expect(uploaded.status).toBe(200);
    const avatarUrl = (await uploaded.json() as { avatar: string }).avatar;
    expect(avatarUrl).toMatch(/^\/api\/avatars\/[A-Za-z0-9_-]+\/[0-9a-f]{16}\.png$/);
    const created = await fetch(origin + '/api/rooms', {
      method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '头像房间', seatCount: 5, roomKey: ROOM_KEY }),
    });
    const room = await created.json() as { members: { accountId: string; avatar?: string }[] };
    expect(room.members).toHaveLength(1);
    expect(room.members[0]?.avatar).toBe(avatarUrl);
  });
  it('replaces sessions from other browsers while keeping same-browser tabs signed in', async () => {
    const server = await createTestServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    cleanup.push(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const login = (browserId: string) => fetch(origin + '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'player1', password: PASSWORD, ...captchaInput(server), browserId }),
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
  it('closes public registration and permits only provisioned accounts', async () => {
    const server = await createTestServer();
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
    expect(await registration.json()).toMatchObject({ error: { code: 'registration-disabled' } });
    const login = await fetch(origin + '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...credentials, ...captchaInput(server) }),
    });
    expect(login.status).toBe(401);
  });
  it('edits the display name and avatar through the authenticated account endpoints', async () => {
    const server = await createTestServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    cleanup.push(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const login = await fetch(origin + '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'player1', password: PASSWORD, ...captchaInput(server) }),
    });
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
    const send = (path: string, method: string, body: unknown) => fetch(origin + path, {
      method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });

    const renamed = await send('/api/accounts/me', 'PATCH', { displayName: '新昵称' });
    expect(renamed.status).toBe(200);
    expect(await renamed.json()).toMatchObject({ username: 'player1', email: 'player1@qq.com', displayName: '新昵称', avatar: null });
    expect(await (await fetch(origin + '/api/auth/me', { headers: { Cookie: cookie } })).json()).toMatchObject({ displayName: '新昵称' });

    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const uploaded = await send('/api/accounts/me/avatar', 'POST', { avatar: png });
    expect(uploaded.status).toBe(200);
    const uploadedBody = await uploaded.json() as { displayName: string; avatar: string };
    expect(uploadedBody).toMatchObject({ displayName: '新昵称' });
    expect(uploadedBody.avatar).toMatch(/^\/api\/avatars\/[A-Za-z0-9_-]+\/[0-9a-f]{16}\.png$/);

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
    const server = await createTestServer();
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
      const loggedIn = await http('/api/auth/login', undefined, { username, password: PASSWORD, ...captchaInput(server) });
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
    const created = await http('/api/rooms', cookies[0], { title: '真实联机验收', seatCount: 5, roomKey: ROOM_KEY });
    expect(created.status).toBe(201);
    const room = await created.json() as { id: string };
    for (let index = 1; index < 6; index++) expect((await http(`/api/rooms/${room.id}/join`, cookies[index], { roomKey: ROOM_KEY })).status).toBe(200);

    const connect = async (index: number): Promise<BrowserPeer> => {
      const socket = new WebSocket(wsUrl, { headers: { Cookie: cookies[index]!, Origin: origin } });
      await once(socket, 'open');
      const peer = new BrowserPeer(socket); peers.push(peer);
      expect((await peer.request('session.get', { roomId: room.id })).ok).toBe(true);
      return peer;
    };
    let host = await connect(0);
    expect((await host.request('room.chooseStoryteller', { roomId: room.id, kind: 'human' })).ok).toBe(true);
    expect((await host.request('room.setScript', { roomId: room.id, script: standardScript(createOfficialRegistry()) })).ok).toBe(true);
    const players: BrowserPeer[] = [];
    for (let index = 1; index < 6; index++) {
      const peer = await connect(index); players.push(peer);
      expect((await peer.request('room.sit', { roomId: room.id, seat: index })).ok).toBe(true);
    }
    const seats = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'].map((role, index) => ({ seat: index + 1, role }));

    const startId = 'start-once';
    expect((await players[0]!.request('game.start', { roomId: room.id, configuration: testSetup(seats.map(seat => seat.role)) })).ok).toBe(false);
    expect((await host.request('game.start', { roomId: room.id, configuration: testSetup(seats.map(seat => seat.role)) }, startId)).ok).toBe(true);
    const dealt = await host.snapshot(snapshot => snapshot.game?.lifecycle === 'ready' && !snapshot.game.busy);
    expect(dealt.game!.decisions).toEqual([]);
    expect((await host.request('game.command', { roomId: room.id, command: { type: 'enterNight' } })).ok).toBe(true);
    const starting = await host.snapshot(snapshot => !!snapshot.game?.decisions.length, 'first-night decision');
    expect(starting.room.status).toBe('playing');
    expect((await host.request('game.start', { roomId: room.id, configuration: testSetup(seats.map(seat => seat.role)) })).ok).toBe(false); // a fresh id must reject before the blocked room queue
    expect((await host.request('room.stand', { roomId: room.id })).ok).toBe(false); // rejects immediately while engine writer waits
    const pendingId = starting.game!.decisions[0]!.id;
    host.close();
    host = await connect(0);
    expect((await host.snapshot(snapshot => snapshot.game?.decisions.some(decision => decision.id === pendingId) === true)).game!.decisions).not.toHaveLength(0);
    expect((await host.request('game.start', { roomId: room.id, configuration: testSetup(seats.map(seat => seat.role)) }, startId)).ok).toBe(true);
    const reused = await host.request('game.command', { roomId: room.id, command: { type: 'enterDay' } }, startId);
    expect(reused.ok).toBe(false);
    if (!reused.ok) expect(reused.error.code).toBe('invalid-request');

    const answerDecision = async (decision: DecisionDto, killSeat = 1) => {
      let answer: unknown;
      if (decision.type === 'confirmation') answer = { confirmed: true };
      else if (decision.type === 'information') answer = decision.information!.value;
      else if (decision.type === 'informationPlan') {
        const plan = decision.informationPlan!.plan;
        const option = plan.options.find(option => option.id === plan.defaultOptionId) ?? plan.options[0]!;
        answer = { planId: plan.id, revision: plan.revision, optionId: option.id };
      }
      else if (decision.type === 'recognition') answer = true;
      else if (decision.type === 'bluffs') answer = decision.roles.slice(0, 3);
      else if (decision.type === 'pairInformation') {
        const pair = decision.pairs[0];
        answer = pair ? { type: 'twoPlayersOneRole', players: [{ seat: pair.first }, { seat: pair.second }], role: pair.roles[0] }
          : { type: decision.noneType };
      } else if (decision.type === 'choosePlayer') answer = [{ seat: decision.ownerSeat === 4 ? 4 : killSeat }];
      else throw new Error(`Unsupported live decision ${decision.type}`);
      const owner = decision.ownerSeat === undefined ? host : players[decision.ownerSeat - 1]!;
      await owner.snapshot(snapshot => snapshot.game?.decisions.some(candidate => candidate.id === decision.id && candidate.canAnswer) === true);
      if (decision.ownerSeat === 4 && seats.length >= 7) {
        // Setup recognition must arrive before the Poisoner is asked to act,
        // while the engine is still waiting inside its first-night command.
        const recognized = await owner.waitForLog(room.id, entries => entries.some(entry => entry.event.type === 'information.received' && entry.event.actualMessage.type === 'evilRecognition'), 'recognition before poison choice');
        const information = recognized.find(entry => entry.event.type === 'information.received' && entry.event.actualMessage.type === 'evilRecognition')!;
        expect(information.event).not.toHaveProperty('bluffs');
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
    expect((await players[0]!.logs(room.id)).some(entry => JSON.stringify(entry.event).includes('evilRecognition'))).toBe(false);
    await players[4]!.snapshot(snapshot => snapshot.game?.busy === false);
    const evilLog = await players[4]!.logs(room.id);
    expect(evilLog.some(entry => JSON.stringify(entry.event).includes('evilRecognition'))).toBe(seats.length >= 7);
    expect(JSON.stringify(evilLog).includes('bluffs')).toBe(seats.length >= 7);
    expect((await players[0]!.request('game.command', { roomId: room.id, command: { type: 'enterDay' } })).ok).toBe(false);
    expect((await host.request('game.command', { roomId: room.id, command: { type: 'enterDay' } })).ok).toBe(true);
    await host.snapshot(snapshot => snapshot.game?.phase === 'day' && !snapshot.game.busy);
    expect((await host.request('game.command', { roomId: room.id, command: { type: 'startVote' } })).ok).toBe(false);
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
    const accepting = await host.snapshot(snapshot => snapshot.game?.dayStage === 'accepting' && !!snapshot.game.decisions.length, 'nomination acceptance');
    expect(accepting.game!.voting).toBeNull();
    expect((await host.request('decision.answer', { roomId: room.id, decisionId: accepting.game!.decisions[0]!.id, answer: { confirmed: true } })).ok).toBe(true);
    const debate = await host.snapshot(snapshot => snapshot.game?.dayStage === 'debate', 'nomination discussion');
    expect(debate.game!.pendingNomination).toEqual({ nominator: 3, nominee: 5 });
    expect(debate.game!.voting).toBeNull();
    expect((await players[2]!.request('game.command', { roomId: room.id, command: { type: 'startVote' } })).ok).toBe(false);
    expect((await host.request('game.command', { roomId: room.id, command: { type: 'startVote' } })).ok).toBe(true);
    const vote = await host.snapshot(snapshot => snapshot.game?.voting?.order.length === 5, 'voting');
    expect(vote.game!.voting!.order).toEqual([1, 2, 3, 4, 5]);
    const voteId = vote.game!.voting!.id;
    for (const peer of players) expect((await peer.request('vote.set', { roomId: room.id, voteId, raised: true, useDeadVote: true })).ok).toBe(true);
    const beforeReview = await players[1]!.logs(room.id);
    const ceremony = { type: 'publicClaim' as const, claim: { type: 'slayer' as const, target: 5, intentId: 'wire-dead-bluff' } };
    expect((await players[0]!.request('game.command', { roomId: room.id, command: ceremony })).ok).toBe(true);
    const reviewing = await host.snapshot(snapshot => snapshot.game?.pendingDeclarationReview?.claim.type === 'slayer', 'private declaration review');
    const review = reviewing.game!.pendingDeclarationReview!;
    expect(review).toMatchObject({ actor: 1, day: 2, claim: ceremony.claim });
    expect(reviewing.game!.pendingDeclaration).toBeUndefined();
    expect(reviewing.game!.decisions).toEqual([]);
    const authorReview = await players[0]!.snapshot(snapshot => snapshot.game?.pendingDeclarationReview?.id === review.id);
    expect(authorReview.game!.pendingDeclarationReview).toEqual(review);
    expect(authorReview.game!.self!.usedDeclarationsToday).toEqual(['slayer']);
    expect((await players[1]!.request('session.get', { roomId: room.id })).ok).toBe(true);
    expect(players[1]!.latest!.game!.pendingDeclarationReview).toBeUndefined();
    expect(players[1]!.latest!.game!.pendingDeclaration).toBeUndefined();
    expect(players[1]!.latest!.game!.declarationResult).toBeUndefined();
    expect(await players[1]!.logs(room.id)).toEqual(beforeReview);
    expect((await players[0]!.request('game.command', { roomId: room.id, command: { type: 'reviewDeclaration', id: review.id, actor: review.actor, day: review.day, allow: true } })).ok).toBe(false);
    expect((await host.request('game.command', { roomId: room.id, command: { type: 'reviewDeclaration', id: review.id, actor: review.actor, day: review.day, allow: true } })).ok).toBe(true);
    const held = await host.snapshot(snapshot => snapshot.game?.declarationPresentation?.id === 'wire-dead-bluff' && snapshot.game.declarationPresentation.stage === 'revealing', 'public declaration');
    expect(held.game!.decisions).toEqual([]);
    const publicHeld = await players[1]!.snapshot(snapshot => snapshot.game?.pendingDeclaration?.intentId === 'wire-dead-bluff');
    expect(publicHeld.game!.decisions).toEqual([]);
    expect(publicHeld.game!.pendingDeclaration).toEqual({ actor: 1, ability: 'slayer', target: 5, intentId: 'wire-dead-bluff' });
    expect((await host.request('vote.advance', { roomId: room.id, voteId })).ok).toBe(false);
    await host.snapshot(snapshot => !snapshot.game?.pendingDeclaration && snapshot.game?.declarationResult?.intentId === 'wire-dead-bluff');
    players[0]!.close(); players[0] = await connect(1);
    expect((await players[0]!.request('game.command', { roomId: room.id, command: ceremony })).ok).toBe(true);
    expect(players[0]!.latest!.game!.declarationResult?.text).toBe('没有发生任何事');
    for (let cursor = 0; cursor < 5; cursor++) {
      expect((await host.request('vote.advance', { roomId: room.id, voteId })).ok).toBe(true);
      if (cursor < 4) await host.snapshot(snapshot => snapshot.game?.voting?.cursor === cursor + 1);
    }
    await host.snapshot(snapshot => snapshot.game?.pendingExecution === 5 && !snapshot.game.busy);
    const consumed = await players[0]!.request('session.get', { roomId: room.id });
    expect(consumed.ok && 'game' in consumed.result && consumed.result.game?.players[0]!.deadVoteAvailable).toBe(false);
    expect((await players[0]!.request('vote.set', { roomId: room.id, voteId, raised: true, useDeadVote: true })).ok).toBe(false);
    const beforeBlocked = await players[2]!.logs(room.id);
    const blockedStatement = { type: 'publicClaim' as const, intentId: 'wire-blocked-statement', claim: { type: 'statement' as const, text: '这条声明不能公开' } };
    expect((await players[1]!.request('game.command', { roomId: room.id, command: blockedStatement })).ok).toBe(true);
    const blockReview = await host.snapshot(snapshot => snapshot.game?.pendingDeclarationReview?.actor === 2, 'statement review');
    const blockedId = blockReview.game!.pendingDeclarationReview!.id;
    expect(blockReview.game!.pendingDeclarationReview!.claim).toEqual(blockedStatement.claim);
    await players[1]!.snapshot(snapshot => snapshot.game?.pendingDeclarationReview?.id === blockedId);
    expect((await host.request('game.command', { roomId: room.id, command: { type: 'reviewDeclaration', id: blockedId, actor: 2, day: 2, allow: false } })).ok).toBe(true);
    const blocked = await players[1]!.snapshot(snapshot => snapshot.game?.declarationReviewResult?.id === blockedId, 'blocked declaration result');
    expect(blocked.game!.declarationReviewResult).toEqual({ id: blockedId, actor: 2, day: 2, allowed: false });
    expect(blocked.game!.pendingDeclarationReview).toBeUndefined();
    expect(blocked.game!.self!.usedDeclarationsToday).toEqual(['gossip']);
    expect((await players[2]!.request('session.get', { roomId: room.id })).ok).toBe(true);
    expect(players[2]!.latest!.game!.pendingDeclarationReview).toBeUndefined();
    expect(players[2]!.latest!.game!.declarationReviewResult).toBeUndefined();
    expect(await players[2]!.logs(room.id)).toEqual(beforeBlocked);
    expect((await players[1]!.request('game.command', { roomId: room.id, command: { type: 'publicClaim', intentId: 'wire-after-block', claim: { type: 'statement', text: '同一角色类型的第二次声明' } } })).ok).toBe(false);
    players[1]!.close(); players[1] = await connect(2);
    expect(players[1]!.latest!.game!.self!.usedDeclarationsToday).toEqual(['gossip']);
    expect(players[1]!.latest!.game!.declarationReviewResult).toEqual(blocked.game!.declarationReviewResult);
    expect((await players[1]!.request('game.command', { roomId: room.id, command: blockedStatement })).ok).toBe(true);
    expect((await players[1]!.request('game.command', { roomId: room.id, command: { type: 'publicClaim', intentId: 'wire-after-reconnect', claim: { type: 'statement', text: '重新连接后再试' } } })).ok).toBe(false);
    expect(await players[2]!.logs(room.id)).toEqual(beforeBlocked);
    expect((await host.request('game.command', { roomId: room.id, command: { type: 'endNominations' } })).ok).toBe(true);
    expect((await host.request('game.command', { roomId: room.id, command: { type: 'execute' } })).ok).toBe(true);
    const ended = await players[0]!.snapshot(snapshot => snapshot.game?.lifecycle === 'ended' && snapshot.room.status === 'finished', 'good victory');
    expect(ended.room.status).toBe('finished'); expect(ended.game!.verdict!.winner).toBe('good');
    expect(ended.game!.players.find(seat => seat.seat === 5)!.role).toBe('imp');
    const player1Id = ((await (await http('/api/auth/me', cookies[1])).json()) as { id: string }).id;
    const stats = await http(`/api/accounts/${player1Id}/stats`, cookies[1]);
    expect(stats.status).toBe(200);
    expect(await stats.json()).toMatchObject({
      total: { games: 1, wins: 1 },
      byAlignment: {
        good: { games: 1, wins: 1 },
        evil: { games: 0, wins: 0 },
      },
      byRole: [{ role: 'washerwoman', games: 1, wins: 1 }],
    });
    const logout = await http('/api/auth/logout', cookies[1], {});
    expect(logout.status).toBe(200);
    expect((await http('/api/auth/me', cookies[1])).status).toBe(401);
    const closed = once(players[0]!.socket, 'close');
    players[0]!.socket.send(JSON.stringify({ version: PROTOCOL_VERSION, kind: 'request', requestId: randomUUID(), type: 'session.get', payload: { roomId: room.id } }));
    await closed;
  }, 30_000);
});

it('keeps an ended game finished when stats persistence fails', async () => {
  const logged: { message: string; error: unknown }[] = [];
  const server = await createTestServer(
    { logger: { info() {}, warn() {}, error: (message, error) => { logged.push({ message, error }); } } },
    { gameStatsRepository: {
      record: async () => { throw new Error('stats storage offline'); },
      summary: async () => ({ total: { games: 0, wins: 0 }, byAlignment: {}, byRole: [] }),
      history: async () => ({ recent: [], favorites: [] }),
      detail: async () => undefined,
      journal: async () => 'not-found' as const,
      setFavorite: async () => 'not-found' as const,
    } },
  );
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  cleanup.push(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const wsUrl = origin.replace('http:', 'ws:') + '/ws';
  const peers: BrowserPeer[] = [];
  cleanup.push(async () => { for (const peer of peers) peer.close(); });
  const cookies: string[] = [];
  let roomId = '';
  for (const username of ['traveler', 'player1', 'player2', 'player3', 'player4', 'player5']) {
    const login = await fetch(origin + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: PASSWORD, ...captchaInput(server) }) });
    expect(login.status).toBe(200);
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!; cookies.push(cookie);
    if (!roomId) {
      const room = await fetch(origin + '/api/rooms', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: '统计故障', seatCount: 5, roomKey: ROOM_KEY }) });
      roomId = ((await room.json()) as { id: string }).id;
    } else await fetch(`${origin}/api/rooms/${roomId}/join`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ roomKey: ROOM_KEY }) });
    const socket = new WebSocket(wsUrl, { headers: { Cookie: cookie, Origin: origin } });
    await once(socket, 'open');
    const peer = new BrowserPeer(socket); peers.push(peer);
    const joined = await peer.request('session.get', { roomId });
    expect(joined.ok, JSON.stringify(joined)).toBe(true);
    if (peers.length === 1) expect((await peer.request('room.chooseStoryteller', { roomId, kind: 'human' })).ok).toBe(true);
    if (peers.length > 1) expect((await peer.request('room.sit', { roomId, seat: peers.length - 1 })).ok).toBe(true);
  }
  const host = peers[0]!;
  const players = peers.slice(1);
  expect((await host.request('room.setScript', { roomId, script: standardScript(createOfficialRegistry()) })).ok).toBe(true);

  expect((await host.request('game.start', { roomId, configuration: testSetup(['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp']) })).ok).toBe(true);

  await host.snapshot(snapshot => snapshot.game?.lifecycle === 'ready' && !snapshot.game.busy);
  expect((await host.request('game.command', { roomId, command: { type: 'enterNight' } })).ok).toBe(true);
  const answerDecision = async (decision: DecisionDto) => {
    let answer: unknown;
    if (decision.type === 'confirmation') answer = { confirmed: true };
      else if (decision.type === 'information') answer = decision.information!.value;
      else if (decision.type === 'recognition') answer = true;
      else if (decision.type === 'bluffs') answer = decision.roles.slice(0, 3);
    else if (decision.type === 'pairInformation') {
      const pair = decision.pairs[0];
      answer = pair ? { type: 'twoPlayersOneRole', players: [{ seat: pair.first }, { seat: pair.second }], role: pair.roles[0] }
        : { type: decision.noneType };
    } else if (decision.type === 'choosePlayer') answer = [{ seat: 1 }];
    else throw new Error(`Unsupported live decision ${decision.type}`);
    const owner = decision.ownerSeat === undefined ? host : players[decision.ownerSeat - 1]!;
    expect((await owner.request('decision.answer', { roomId, decisionId: decision.id, answer })).ok).toBe(true);
  };
  for (let guard = 0; guard < 40; guard++) {
    const current = await host.request('session.get', { roomId });
    if (!current.ok || !('game' in current.result)) throw new Error('Missing first-night snapshot');
    const game = current.result.game!;
    if (!game.busy && game.decisions.length === 0 && game.lifecycle === 'running') break;
    if (game.decisions.length === 0) { await new Promise(resolve => setTimeout(resolve, 10)); continue; }
    await answerDecision(game.decisions[0]!);
    if (guard === 39) throw new Error('First night did not finish');
  }

  expect((await host.request('game.command', {
    roomId, command: { type: 'forceEnd', winner: 'good', reason: '统计存储故障' },
  })).ok).toBe(true);
  const finished = await host.snapshot(snapshot => snapshot.room.status === 'finished', 'finished despite stats failure');
  expect(finished.game!.lifecycle).toBe('ended');
  await expect.poll(() => logged.length).toBe(1);
  expect(logged[0]!.message).toBe(`game stats write failed (game ${finished.game!.id})`);
  await expect.poll(() => host.failures.length).toBe(0);
  const player1Id = ((await (await fetch(origin + '/api/auth/me', { headers: { Cookie: cookies[1]! } })).json()) as { id: string }).id;
  const stats = await fetch(`${origin}/api/accounts/${player1Id}/stats`, { headers: { Cookie: cookies[1]! } });
  expect(await stats.json()).toMatchObject({ total: { games: 0, wins: 0 } });
}, 30_000);

async function preparedRoom(options: Parameters<typeof createTestServer>[0] = {}) {
  const server = await createTestServer(options);
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const stop = () => server.shutdown();
  cleanup.push(stop);
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const peers: BrowserPeer[] = [];
  cleanup.push(async () => { for (const peer of peers) peer.close(); });
  const cookies: string[] = [];
  let roomId = '';
  for (const username of ['traveler', 'player1', 'player2', 'player3', 'player4', 'player5', 'observer']) {
    const login = await fetch(origin + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: PASSWORD, ...captchaInput(server) }) });
    expect(login.status).toBe(200);
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!; cookies.push(cookie);
    const path = roomId ? '/api/rooms/' + roomId + '/join' : '/api/rooms';
    const response = await fetch(origin + path, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(roomId ? { roomKey: ROOM_KEY } : { title: 'Setup lifecycle', roomKey: ROOM_KEY, seatCount: 5 }) });
    expect(response.ok).toBe(true);
    roomId = (await response.json() as { id: string }).id;
    const socket = new WebSocket(origin.replace('http:', 'ws:') + '/ws', { headers: { Cookie: cookie, Origin: origin } });
    await once(socket, 'open'); const peer = new BrowserPeer(socket); peers.push(peer);
    const joined = await peer.request('session.get', { roomId });
    expect(joined.ok, JSON.stringify(joined)).toBe(true);
    if (peers.length === 1) expect((await peer.request('room.chooseStoryteller', { roomId, kind: 'human' })).ok).toBe(true);
    if (peers.length > 1 && peers.length <= 6) expect((await peer.request('room.sit', { roomId, seat: peers.length - 1 })).ok).toBe(true);
  }
  const host = peers[0]!;
  expect((await host.request('room.setScript', { roomId, script: standardScript(createOfficialRegistry()) })).ok).toBe(true);

  expect((await host.request('room.setVisibility', { roomId, visibility: 'storyteller' })).ok).toBe(true);
  return { server, origin, peers, host, roomId, cookies, stop };
}

it('pushes the journal head after accepted choice and actual information while the hook stays pending', async () => {
  const registry = createOfficialRegistry();
  for (const plugin of registry.all()) registry.register({ ...plugin, hooks: {} });
  let held = false;
  let release!: () => void;
  const imp = registry.get('imp')!;
  registry.register({ ...imp, firstNightOrder: 1, hooks: { onFirstNight: async ctx => {
    await ctx.choose.player({ prompt: 'Target', candidates: [{ seat: 1, alive: true }] });
    await ctx.inform({ type: 'evilNeighborCount', count: 0 });
    held = true;
    await new Promise<void>(resolve => { release = resolve; });
  } } });
  const { peers, host, roomId } = await preparedRoom({ registry });
  expect((await host.request('game.start', { roomId, configuration: testSetup() })).ok).toBe(true);
  await host.snapshot(s => s.game?.lifecycle === 'ready' && !s.game.busy);
  expect((await host.request('game.command', { roomId, command: { type: 'enterNight' } })).ok).toBe(true);
  const owner = peers[5]!;
  const choice = await owner.snapshot(s => s.game?.decisions.some(d => d.kind === 'choose') === true);
  const before = choice.game!.journalHead;
  const decision = choice.game!.decisions.find(d => d.kind === 'choose')!;
  expect((await owner.request('decision.answer', { roomId, decisionId: decision.id, answer: [1] })).ok).toBe(true);
  await expect.poll(() => held).toBe(true);
  try {
    // BrowserPeer.snapshot only waits for pushes; it does not request a snapshot.
    const updated = await owner.snapshot(s => s.game?.journalHead === before + 2, 'published receipt head while hook waits');
    expect(updated.game).toMatchObject({ busy: true, decisions: [] });
    const entries = await owner.logs(roomId);
    expect(entries.slice(-2).map(e => e.event.type)).toEqual(['choice.made', 'information.received']);
    expect(entries.at(-1)?.event).toMatchObject({ actualMessage: { type: 'evilNeighborCount', count: 0 } });
  } finally { release(); }
  await host.snapshot(s => s.game?.lifecycle === 'running' && !s.game.busy);
}, 30_000);

it('waits after dealing and keeps red-herring selection directly before the player fortune-teller choice', async () => {
  const { peers, host, roomId } = await preparedRoom();
  expect((await host.request('game.start', { roomId, configuration: testSetup() })).ok).toBe(true);
  const ready = await host.snapshot(s => s.game?.lifecycle === 'ready' && !s.game.busy);
  expect(ready.game!.decisions).toEqual([]);
  expect((await host.logs(roomId)).some(entry => entry.event.type === 'ruling.made' && entry.event.rule === 'redHerring')).toBe(false);
  const player = await peers[1]!.snapshot(s => s.game?.self?.role === 'fortuneteller');
  expect(player.game!.decisions).toEqual([]);
  expect((await peers[1]!.request('game.command', { roomId, command: { type: 'enterNight' } })).ok).toBe(false);
  expect((await host.request('game.command', { roomId, command: { type: 'enterDay' } })).ok).toBe(false);
  expect((await host.request('game.command', { roomId, command: { type: 'enterNight' } })).ok).toBe(true);
  const seen: string[] = [];
  for (let index = 0; index < 9; index++) {
    const current = await host.snapshot(s => !!s.game?.decisions.length);
    const decision = current.game!.decisions[0]!;
    seen.push(`${decision.type}:${decision.roleId}:${decision.ownerSeat ?? 'storyteller'}`);
    const answer = decision.type === 'confirmation' ? { confirmed: true } : decision.type === 'information' ? decision.information!.value : decision.type === 'recognition' ? true : decision.type === 'bluffs' ? decision.roles.slice(0, 3)
      : decision.ownerSeat === 4 ? [4] : decision.ownerSeat === 1 ? [2, 5] : [2];
    const owner = decision.ownerSeat === undefined ? host : peers[decision.ownerSeat]!;
    if (decision.ownerSeat !== undefined) {
      expect(decision.canAnswer).toBe(false);
      expect(await host.request('decision.answer', { roomId, decisionId: decision.id, answer })).toMatchObject({ ok: false, error: { code: 'forbidden' } });
      expect(await host.request('decision.abandon', { roomId, decisionId: decision.id })).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    }
    expect((await owner.request('decision.answer', { roomId, decisionId: decision.id, answer })).ok).toBe(true);
    await host.snapshot(s => !s.game?.decisions.some(item => item.id === decision.id));
  }
  expect(seen).toEqual([
    'recognition:imp:storyteller', 'recognition:imp:storyteller', 'bluffs:imp:storyteller',
    'choosePlayer:poisoner:4', 'confirmation:poisoner:storyteller', 'information:empath:storyteller',
    'choosePlayer:fortuneteller:storyteller', 'choosePlayer:fortuneteller:1', 'information:fortuneteller:storyteller',
  ]);
  await host.snapshot(s => s.game?.lifecycle === 'running' && !s.game.busy);
}, 30_000);

it('projects and answers a real onSetup decision before dealing without leaking preparation', async () => {
  const registry = createOfficialRegistry();
  registry.register({ ...fortuneTeller, hooks: { ...fortuneTeller.hooks, onSetup: async ctx => {
    await ctx.storyteller.decide({ type: 'choosePlayer', prompt: '测试发牌决策', candidates: ctx.players, count: { min: 1, max: 1 } });
  } } });
  const { peers, host, roomId } = await preparedRoom({ registry });
  const ready = await host.request('session.get', { roomId });
  expect(ready.ok && 'game' in ready.result && ready.result.setup.readiness.canStart).toBe(false);
  expect((await host.request('game.start', { roomId, configuration: testSetup() })).ok).toBe(true);
  const starting = await host.snapshot(s => s.game?.decisions[0]?.type === 'choosePlayer');
  expect(starting.game).toMatchObject({ lifecycle: 'starting', players: [], journalHead: 0 });
  expect(starting.game).not.toHaveProperty('log');
  expect(starting.game!.id).toBeTruthy();
  expect(starting.game).not.toHaveProperty('self');
  for (const peer of [peers[1]!, peers[6]!]) {
    const result = await peer.request('session.get', { roomId });
    expect(result.ok && 'game' in result.result).toBe(true);
    if (!result.ok || !('game' in result.result)) throw new Error('snapshot missing');
    expect(result.result).not.toHaveProperty('configuration');
    expect(result.result.setup).not.toHaveProperty('rolePresets');
    expect(result.result.game).toMatchObject({ id: starting.game!.id, players: [], journalHead: 0, decisions: [] });
    expect((await peer.request('room.getConfiguration', { roomId })).ok).toBe(false);
  }
  const decision = starting.game!.decisions[0]!;
  expect((await peers[1]!.request('decision.answer', { roomId, decisionId: decision.id, answer: [{ seat: 1 }] })).ok).toBe(false);
  expect((await host.request('decision.answer', { roomId, decisionId: decision.id, answer: [{ seat: decision.candidates[0] }] })).ok).toBe(true);
  const dealt = await host.snapshot(s => s.game?.players.length === 5);
  expect(dealt.game!.id).toBe(starting.game!.id);
  expect(dealt.game!.players[0]!.role).toBe('fortuneteller');
});

it('rechecks preparation reads on replay after configuration and storyteller authority change', async () => {
  const { host, peers, roomId } = await preparedRoom();
  const before = await host.request('room.getConfiguration', { roomId }, 'configuration-read');
  expect(before.ok && 'rolePresets' in before.result && before.result.rolePresets).toHaveLength(0);
  expect((await host.request('room.setTime', { roomId, key: 'chat', value: 180 })).ok).toBe(true);
  const after = await host.request('room.getConfiguration', { roomId }, 'configuration-read');
  expect(after.ok && 'rolePresets' in after.result && after.result.rolePresets).toHaveLength(0);
  expect(after.ok && 'times' in after.result && after.result.times?.chat).toBe(180);
  const observer = peers[6]!;
  const current = await observer.request('session.get', { roomId });
  if (!current.ok || !('room' in current.result)) throw new Error('snapshot missing');
  const targetId = current.result.room.members.find(member => member.displayName === 'observer')!.accountId;
  expect((await host.request('room.transferStoryteller', { roomId, targetId })).ok).toBe(true);
  expect((await host.request('room.getConfiguration', { roomId }, 'configuration-read')).ok).toBe(false);
  expect((await observer.request('room.getConfiguration', { roomId })).ok).toBe(true);
});

it('delivers accepted startup failure only to its actor after rollback removes the session', async () => {
  const registry = createOfficialRegistry();
  registry.register({ ...fortuneTeller, hooks: { ...fortuneTeller.hooks, onSetup: async ctx => {
    await ctx.storyteller.decide({ type: 'choosePlayer', prompt: '测试发牌决策', candidates: ctx.players, count: { min: 1, max: 1 } });
    throw new Error('private storage detail must never escape');
  } } });
  const { host, peers, roomId } = await preparedRoom({ registry });
  expect((await host.request('game.start', { roomId, configuration: testSetup() }, 'accepted-start')).ok).toBe(true);
  const starting = await host.snapshot(s => s.game?.decisions[0]?.type === 'choosePlayer');
  const decision = starting.game!.decisions[0]!;
  expect((await host.request('decision.answer', { roomId, decisionId: decision.id, answer: [{ seat: decision.candidates[0] }] })).ok).toBe(true);
  await expect.poll(() => host.failures.length).toBe(1);
  expect(host.failures[0]).toMatchObject({ type: 'operation.failed', roomId, requestId: 'accepted-start', error: { code: 'internal-error' } });
  expect(JSON.stringify(host.failures)).not.toContain('private storage');
  const lobby = await host.snapshot(s => s.room.status === 'lobby' && s.game === null);
  expect(lobby.configuration!.rolePresets).toHaveLength(5);
  expect(peers.slice(1).every(peer => peer.failures.length === 0)).toBe(true);
});

it('closes transport and storage once even when manager gateway disposal throws', async () => {
  const gateway = createDecisionGateway();
  let gatewayCloses = 0, storageCloses = 0;
  const { server, host, roomId, stop, peers } = await preparedRoom({ createGateway: () => ({ ...gateway, get closed() { return gateway.closed; }, close() { if (gateway.closed) return; gatewayCloses++; gateway.close(); throw new Error('gateway cleanup failed'); } }) });
  server.container.close = async () => { storageCloses++; throw new Error('storage cleanup failed'); };
  expect((await host.request('game.start', { roomId, configuration: testSetup() })).ok).toBe(true);
  await host.snapshot(s => s.game?.lifecycle === 'ready' && !s.game.busy);
  expect((await host.request('game.command', { roomId, command: { type: 'enterNight' } })).ok).toBe(true);
  await host.snapshot(s => !!s.game?.decisions.length);
  const closed = peers.map(peer => once(peer.socket, 'close'));
  await expect(server.shutdown()).rejects.toBeInstanceOf(AggregateError);
  cleanup.splice(cleanup.indexOf(stop), 1);
  await Promise.all(closed);
  expect(server.listening).toBe(false);
  expect(gatewayCloses).toBe(1);
  expect(storageCloses).toBe(1);
  await expect(server.shutdown()).rejects.toBeInstanceOf(AggregateError);
  expect(gatewayCloses).toBe(1);
  expect(storageCloses).toBe(1);
});

it('limits each account to one active room and reports it through /api/rooms/mine', async () => {
  const server = await createTestServer();
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  cleanup.push(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const login = async (username: string) => {
    const response = await fetch(origin + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: PASSWORD, ...captchaInput(server) }) });
    expect(response.status).toBe(200);
    return response.headers.get('set-cookie')!.split(';')[0]!;
  };
  const send = (path: string, cookie: string, body?: unknown) => fetch(origin + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Cookie: cookie, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const traveler = await login('traveler');
  const player1 = await login('player1');
  const player2 = await login('player2');

  const created = await send('/api/rooms', traveler, { title: '第一间', seatCount: 5, roomKey: ROOM_KEY });
  expect(created.status).toBe(201);
  const room = await created.json() as { id: string };
  expect(await (await send('/api/rooms/mine', traveler)).json()).toMatchObject({ activeRoom: { id: room.id, status: 'lobby' } });
  const duplicate = await send('/api/rooms', traveler, { title: '第二间', seatCount: 5, roomKey: ROOM_KEY });
  expect(duplicate.status).toBe(409);
  expect(await duplicate.json()).toMatchObject({ error: { code: 'active-room' } });

  expect((await send(`/api/rooms/${room.id}/join`, player1, { roomKey: ROOM_KEY })).status).toBe(200);
  expect(await (await send('/api/rooms/mine', player1)).json()).toMatchObject({ activeRoom: { id: room.id } });
  const other = await send('/api/rooms', player2, { title: '另一间', seatCount: 5, roomKey: ROOM_KEY });
  expect(other.status).toBe(201);
  const otherRoom = await other.json() as { id: string };
  const blocked = await send(`/api/rooms/${otherRoom.id}/join`, player1, { roomKey: ROOM_KEY });
  expect(blocked.status).toBe(409);
  expect(await blocked.json()).toMatchObject({ error: { code: 'active-room' } });
  expect(await (await send('/api/rooms/mine', player2)).json()).toMatchObject({ activeRoom: { id: otherRoom.id } });
});

it('enforces room keys, reconnects members without a key, and notifies removed members', async () => {
  const { server, origin, peers, host, roomId, cookies } = await preparedRoom();
  await server.services.accounts.register({ username: 'outsider', email: 'outsider@qq.com', displayName: 'Outsider', password: PASSWORD });
  const login = await fetch(origin + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'outsider', password: PASSWORD, ...captchaInput(server) }) });
  const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
  const join = (body: unknown, session = cookie) => fetch(origin + '/api/rooms/' + roomId + '/join', { method: 'POST', headers: { Cookie: session, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  expect((await join({ roomId, roomKey: ROOM_KEY })).status).toBe(400);
  const missing = await join({}); expect(missing.status).toBe(400);
  expect(await missing.json()).toMatchObject({ error: { code: 'wrong-room-key' } });
  let rejected: Response | undefined;
  for (let i = 0; i < 8; i++) { rejected = await join({ roomKey: 'Wrong-26' }); if (rejected.status === 429) break; }
  expect(rejected!.status).toBe(429);
  expect(Number(rejected!.headers.get('retry-after'))).toBeGreaterThan(0);
  expect(await rejected!.json()).toMatchObject({ error: { code: 'join-cooldown', retryAfterMs: expect.any(Number) } });
  expect((await join({}, cookies[1])).status).toBe(200);
  const observer = peers[6]!;
  const snapshot = await observer.request('session.get', { roomId });
  if (!snapshot.ok || !('game' in snapshot.result)) throw new Error('snapshot missing');
  const target = snapshot.result.room.members.find(member => member.displayName === 'observer')!;
  const removed = new Promise<string>(resolve => observer.socket.on('message', data => { const message = JSON.parse(data.toString()); if (message.type === 'room.removed') resolve(message.reason); }));
  expect((await host.request('room.kick', { roomId, targetId: target.accountId })).ok).toBe(true);
  expect(await removed).toBe('kicked');
  expect((await observer.request('session.get', { roomId })).ok).toBe(false);
  expect((await join({}, cookies[6])).status).toBe(400);
});

it('labels a dissolved room notification for remaining members', async () => {
  const { host, peers, roomId } = await preparedRoom();
  const removed = new Promise<string>(resolve => peers[1]!.socket.on('message', data => { const message = JSON.parse(data.toString()); if (message.type === 'room.removed') resolve(message.reason); }));
  expect((await host.request('room.close', { roomId })).ok).toBe(true);
  expect(await removed).toBe('closed');
});

it('lets the host rename the room in the lobby and during play', async () => {
  const { host, peers, roomId } = await preparedRoom();
  expect((await peers[1]!.request('room.rename', { roomId, title: '非房主改名' })).ok).toBe(false);
  expect((await host.request('room.rename', { roomId, title: '新的钟楼' })).ok).toBe(true);
  await peers[1]!.snapshot(s => s.room.title === '新的钟楼', 'member sees rename');
  expect((await host.request('game.start', { roomId, configuration: testSetup() })).ok).toBe(true);
  await host.snapshot(s => s.game?.lifecycle === 'ready' && !s.game.busy);
  expect((await host.request('room.rename', { roomId, title: '对局中的钟楼' })).ok).toBe(true);
  const updated = await peers[1]!.snapshot(s => s.room.title === '对局中的钟楼', 'playing rename');
  expect(updated.room.status).toBe('playing');
}, 30_000);

it('lets the host rotate the room key in the lobby only', async () => {
  const { server, origin, host, peers, cookies, roomId } = await preparedRoom();
  const before = await host.snapshot(() => true);
  expect((await peers[1]!.request('room.setKey', { roomId, roomKey: 'Next-27' })).ok).toBe(false);
  const rotated = await host.request('room.setKey', { roomId, roomKey: 'Next-27' });
  expect(rotated.ok).toBe(true);
  if (!rotated.ok) throw new Error('key rotation rejected');
  const view = rotated.result as { id: string; version: number };
  expect(view.version).toBe(before.room.version + 1);
  expect(view).not.toHaveProperty('keyHash');
  await peers[1]!.snapshot(s => s.room.version === view.version, 'member sees key rotation');

  // 已在房成员重连只凭房号恢复，不带新旧密钥。
  const reconnect = await fetch(origin + '/api/rooms/' + roomId + '/join', {
    method: 'POST', headers: { Cookie: cookies[1]!, 'Content-Type': 'application/json' }, body: JSON.stringify({}),
  });
  expect(reconnect.status).toBe(200);

  await server.services.accounts.register({ username: 'latecomer', email: 'latecomer@qq.com', displayName: 'Latecomer', password: PASSWORD });
  const login = await fetch(origin + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'latecomer', password: PASSWORD, ...captchaInput(server) }),
  });
  expect(login.status).toBe(200);
  const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
  const join = (roomKey: string) => fetch(origin + '/api/rooms/' + roomId + '/join', {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ roomKey }),
  });
  const wrong = await join(ROOM_KEY);
  expect(wrong.status).toBe(400);
  expect(await wrong.json()).toMatchObject({ error: { code: 'wrong-room-key' } });
  expect((await join('Next-27')).status).toBe(200);

  expect((await host.request('game.start', { roomId, configuration: testSetup() })).ok).toBe(true);
  await host.snapshot(s => s.game?.lifecycle === 'ready' && !s.game.busy);
  const rejected = await host.request('room.setKey', { roomId, roomKey: 'Later-28' });
  expect(rejected.ok).toBe(false);
  if (rejected.ok) throw new Error('rotation accepted after start');
  expect(rejected.error.code).toBe('room-started');
}, 30_000);
