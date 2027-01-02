import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createVoicePolicy } from './policy.js';
import { relayMonitor } from './relay-status.js';
import type { VoiceDashboard, VoiceRoomAccess, VoiceRoomAction } from '@ticktale/protocol/voice';
import { WebSocket, WebSocketServer } from 'ws';
import type { Application, WebSocketOptions } from '@ticktale/communication';
import type { RoomView } from '@ticktale/room';
import { voiceDelivery, voiceRequest, type VoiceControl, type VoiceEvent, type VoiceRequest } from '@ticktale/protocol/voice';
import type { ServerConfig } from '../../infrastructure/env.js';
import { createConversations, permission, type Authority, type Watcher } from './conversations.js';
type ReadRoom = (roomId: string) => Promise<Authority | undefined>;
interface Member {
  accountId: string;
  peer: string;
  canSpeak: boolean;
  binding: string;
  socket: WebSocket;
  listenId?: number;
}
interface Table {
  key: string;
  roomId: string;
  createdAt: number;
  window: string;
  link: WebSocket;
  peers: Map<string, Member>;
  pending: VoiceControl[];
  lastPong: number;
}

function send(socket: WebSocket, event: VoiceEvent) {
  if (socket.readyState !== WebSocket.OPEN) return;
  if (socket.bufferedAmount > 512 * 1024) return socket.terminate();
  socket.send(JSON.stringify(event));
}

// Each public table or two-person conversation owns a separate relay router. It carries no account identifiers.
export function createPublicVoice(app: Application, read: ReadRoom, info: (id: string) => Promise<RoomView>, config: NonNullable<ServerConfig['voice']>,
  noteVoice?: (roomId: string, window: string, actorId: string) => void) {
  const tls = config.tls && { ca: readFileSync(config.tls.ca), cert: readFileSync(config.tls.cert), key: readFileSync(config.tls.key) };
  const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024, perMessageDeflate: false });
  const channels = new Map<string, Table>();
  const occupied = new Map<string, Member>();
  let disposed = false;

  const conversations = createConversations({
    reserve(roomId, players) {
      const error = capacity(roomId, players);
      if (error) return error === 4004 ? '同时使用语音的房间已满' : '本桌语音人数已满';
      const table = channels.get(roomId);
      for (const id of players) {
        const member = occupied.get(id);
        if (member && !table?.peers.has(member.peer)) return '请先退出其他房间的语音';
      }
    },
    leavePublic(roomId, accountId) {
      const member = occupied.get(accountId);
      const table = channels.get(roomId);
      if (table && member) remove(table, member, 4006);
    },
    disconnect(id) {
      const table = channels.get(id);
      if (table) shutdown(table, 4006);
    },
  });

  // A pair uses two seats in its original room, including the short connection handshake.
  function capacity(roomId: string, players: string[]) {
    const seats = new Set<string>();
    const active = new Set<string>();
    for (const table of channels.values()) {
      active.add(table.roomId);
      if (table.roomId === roomId) for (const m of table.peers.values()) seats.add(m.accountId);
    }
    for (const call of conversations.reserved()) {
      active.add(call.roomId);
      if (call.roomId === roomId) for (const id of call.players) seats.add(id);
    }
    const settings = policy.current.settings;
    if (!active.has(roomId) && active.size >= settings.maxRooms) return 4004;
    const total = new Set([...seats, ...players]).size;
    if (total > seats.size && total > settings.maxMembers) return 4005;
  }

  const monitor = relayMonitor(config.url, tls);
  const pauses = new Map<string, { createdAt: number; adminPaused: boolean; hostPaused: boolean }>();
  const policy = createVoicePolicy(config, () => {
    if (!policy.current.settings.allowHostControl) {
      for (const [id, flags] of pauses) {
        flags.hostPaused = false;
        if (!flags.adminPaused) pauses.delete(id);
      }
    }
    for (const id of conversations.rooms()) {
      if (!policy.allowed(id)) conversations.validate(id);
      else if (!policy.current.settings.allowSpectators) conversations.removeSpectators(id);
    }
    for (const table of channels.values()) {
      if (!allowed(table.roomId, table.createdAt)) shutdown(table, 4003);
      else if (!policy.current.settings.allowSpectators) {
        for (const m of table.peers.values()) if (!m.canSpeak) remove(table, m, 4003);
      }
    }
  });
  function flagsFor(id: string, createdAt: number) {
    const flags = pauses.get(id);
    return flags?.createdAt === createdAt ? flags : { createdAt, adminPaused: false, hostPaused: false };
  }
  function allowed(id: string, createdAt: number) {
    const flags = flagsFor(id, createdAt);
    return policy.allowed(id) && !flags.adminPaused && !flags.hostPaused;
  }
  async function access(roomId: string, actorId: string): Promise<VoiceRoomAccess> {
    await policy.refresh();
    if (!policy.allowed(roomId)) return { enabled: false };
    const room = await info(roomId).catch(() => undefined);
    const grant = permission(room, actorId);
    if (!room || !grant || room.status === 'closed' || !policy.allowed(roomId)) return { enabled: false };
    const flags = flagsFor(roomId, room.createdAt);
    const settings = policy.current.settings;
    return {
      enabled: !flags.adminPaused && !flags.hostPaused && (settings.allowSpectators || grant.canSpeak),
      ...(!settings.allowSpectators && !grant.canSpeak && { pairs: conversations.pairs(roomId) }),
      ...(room.hostId === actorId && settings.allowHostControl && !flags.adminPaused &&
        { hostControl: { createdAt: room.createdAt, paused: flags.hostPaused } }),
    };
  }
  async function pause(input: VoiceRoomAction, actorId?: string) {
    await policy.refresh();
    const { roomId, createdAt, paused } = input;
    const room = await info(roomId).catch(() => undefined);
    if (!room || room.status === 'closed' || room.createdAt !== createdAt) return 'missing';
    const flags = flagsFor(roomId, createdAt);
    if (actorId !== undefined) {
      if (room.hostId !== actorId || !policy.current.settings.allowHostControl || flags.adminPaused || !policy.allowed(roomId)) return 'forbidden';
      flags.hostPaused = paused;
    } else flags.adminPaused = paused;
    if (flags.adminPaused || flags.hostPaused) pauses.set(roomId, flags);
    else pauses.delete(roomId);
    if (paused) {
      conversations.validate(roomId);
      for (const table of channels.values()) if (table.roomId === roomId && table.createdAt === createdAt) shutdown(table, 4003);
    }
    return 'ok';
  }
  async function dashboard(): Promise<VoiceDashboard> {
    const [relay] = await Promise.all([monitor(), policy.refresh()]);
    const rows: VoiceDashboard['rooms'] = [];
    const ids = new Set([...channels.values()].map(t => t.roomId).concat([...pauses.keys()]));
    await Promise.all([...ids].map(async roomId => {
      const room = await info(roomId).catch(() => undefined);
      if (!room || room.status === 'closed') return;
      const { createdAt, title } = room;
      const flags = flagsFor(roomId, createdAt);
      let members = 0;
      for (const t of channels.values()) if (t.roomId === roomId && t.createdAt === createdAt) members += t.peers.size;
      if (members || flags.adminPaused || flags.hostPaused) rows.push({ roomId, ...flags, title, members });
    }));
    return { ...policy.current, storage: policy.storage, relay, rooms: rows.sort((a, b) => a.roomId.localeCompare(b.roomId)) };
  }

  function shutdown(table: Table, code = 1011) {
    if (channels.get(table.key) !== table) return;
    channels.delete(table.key);
    conversations.disconnected(table.key);
    for (const m of table.peers.values()) {
      occupied.delete(m.accountId);
      m.socket.close(code);
    }
    table.peers.clear();
    table.link.terminate();
  }
  function forward(table: Table, command: VoiceControl) {
    if (channels.get(table.key) !== table) return;
    const { link } = table;
    if (link.readyState === WebSocket.CONNECTING && table.pending.length < 128) {
      table.pending.push(command);
    } else if (link.readyState === WebSocket.OPEN && link.bufferedAmount < 1024 * 1024) {
      link.send(JSON.stringify(command));
    } else shutdown(table);
  }
  function openTable(key: string, roomId: string, window: string, createdAt: number) {
    const link = new WebSocket(config.url, { ...tls, handshakeTimeout: 6000, perMessageDeflate: false, maxPayload: 65536 });
    const table: Table = { key, roomId, createdAt, window, link, peers: new Map(), pending: [], lastPong: Date.now() };
    link.on('pong', () => { table.lastPong = Date.now(); });
    channels.set(key, table);
    link.on('error', () => shutdown(table));
    link.on('close', () => shutdown(table));
    link.on('open', () => {
      table.lastPong = Date.now();
      for (const cmd of table.pending.splice(0)) forward(table, cmd);
    });
    link.on('message', raw => {
      try {
        const { peer, message } = voiceDelivery.parse(JSON.parse(raw.toString()));
        const member = table.peers.get(peer);
        if (member) {
          if (message.type === 'failed') remove(table, member, 1011);
          else {
            if (message.type === 'result' && message.id === member.listenId) {
              conversations.listening(table.key, member.accountId);
              if (!message.data.error) noteVoice?.(table.roomId, table.window, member.accountId);
            }
            send(member.socket, message);
          }
        }
      } catch { shutdown(table); }
    });
    return table;
  }
  function roster(table: Table) {
    const members = Array.from(table.peers.values(), ({ peer, accountId }) => ({ peer, accountId }));
    for (const m of table.peers.values()) send(m.socket, { type: 'roster', self: m.peer, canSpeak: m.canSpeak, members });
  }
  function remove(table: Table, member: Member, code: number) {
    if (!table.peers.delete(member.peer)) return;
    occupied.delete(member.accountId);
    member.socket.close(code);
    if (table.key !== table.roomId || !table.peers.size) return shutdown(table, 4006);
    forward(table, { action: 'leave', peer: member.peer });
    roster(table);
  }
  async function validate(roomId: string, renew = false) {
    const tables = [...channels.values()].filter(t => t.roomId === roomId);
    if (!tables.length && !conversations.has(roomId)) return;
    if (renew) await policy.refresh();
    const current = await read(roomId).catch(() => undefined);
    const permitted = current && allowed(roomId, current.room.createdAt);
    conversations.validate(roomId, permitted ? current : undefined);
    for (const table of tables) {
      if (!permitted || !current || current.window !== table.window) { shutdown(table, 4001); continue; }
      for (const m of table.peers.values()) {
        if (permission(current.room, m.accountId)?.binding !== m.binding) remove(table, m, 4001);
      }
      if (renew && table.link.readyState === WebSocket.OPEN) {
        if (Date.now() - table.lastPong > 5000) { shutdown(table); continue; }
        table.link.ping();
        forward(table, { action: 'renew' });
      }
    }
  }
  const unsubscribe = app.subscribe(roomId => {
    void validate(roomId);
    const flags = pauses.get(roomId);
    if (flags) void info(roomId).catch(() => undefined).then(room => {
      if (pauses.get(roomId) === flags && (!room || room.status === 'closed' || room.createdAt !== flags.createdAt)) pauses.delete(roomId);
    });
  });
  const heartbeat = setInterval(() => {
    conversations.tick();
    const ids = new Set(conversations.rooms());
    for (const t of channels.values()) ids.add(t.roomId);
    for (const id of ids) void validate(id, true);
  }, 1000);
  heartbeat.unref();

  function attach(socket: WebSocket, accountId: string, cookie: string | undefined) {
    let table: Table | undefined;
    let member: Member | undefined;
    let watcher: Watcher | undefined;
    let lastId = 0;
    let alive = true;
    let messages = 0;
    let queued = 0;
    let chain = Promise.resolve();
    const stop = (code: number) => {
      if (watcher) conversations.remove(watcher);
      if (table && member) remove(table, member, code);
      else socket.close(code);
    };
    const checkSession = async () => (await app.resolveSession(cookie))?.id === accountId;
    const timer = setInterval(() => {
      if ((!member && !watcher) || !alive) return stop(1008);
      alive = false;
      socket.ping();
      messages = 0;
      void checkSession().then(ok => { if (!ok) stop(1008); }, () => stop(1008));
    }, 5000);
    socket.on('pong', () => { alive = true; });
    socket.on('close', () => { clearInterval(timer); stop(1000); });
    socket.on('error', () => stop(1011));

    async function handle(cmd: VoiceRequest) {
      if (socket.readyState !== WebSocket.OPEN || disposed) return;
      if (!await checkSession()) return stop(1008);
      const roomId = 'roomId' in cmd ? cmd.roomId : watcher?.roomId ?? table?.roomId;
      if (!roomId) return stop(1008);
      if (cmd.action === 'watch' || cmd.action === 'join') {
        if (watcher || member) return stop(1008);
        await policy.refresh();
        if (!policy.allowed(roomId)) return stop(4003);
      }
      const current = await read(roomId);
      if (socket.readyState !== WebSocket.OPEN || disposed) return;
      const grant = permission(current?.room, accountId);
      if (!current || !grant) return stop(1008);
      const settings = policy.current.settings;
      if (!allowed(roomId, current.room.createdAt) || (!grant.canSpeak && !settings.allowSpectators)) return stop(4003);
      // Recheck both seats before admitting media, even if a room-change event is still in flight.
      if ((cmd.action === 'join' && cmd.callId) || (table && table.key !== roomId)) {
        conversations.validate(roomId, current);
      }
      if (cmd.action === 'watch') {
        watcher = { roomId, window: current.window, accountId, binding: grant.binding, canSpeak: grant.canSpeak,
          send: event => send(socket, event), close: () => socket.close(4001) };
        conversations.watch(watcher);
        send(socket, { type: 'result', id: cmd.id, data: {} });
        return;
      }
      if (cmd.action === 'invite' || cmd.action === 'accept' || cmd.action === 'end') {
        if (!watcher) return stop(1008);
        const error = conversations.command(watcher, cmd, current);
        send(socket, { type: 'result', id: cmd.id, data: error ? { error } : {} });
        return;
      }
      if (cmd.action === 'join') {
        if (!conversations.allows(accountId, roomId, current.window, cmd.callId)) return stop(4003);
        if (occupied.has(accountId)) return stop(4002);
        const key = cmd.callId ?? roomId;
        const prior = channels.get(key);
        if (prior && prior.window !== current.window) shutdown(prior, 4001);
        const limit = capacity(roomId, [accountId]);
        if (limit) return stop(limit);
        table = channels.get(key) ?? openTable(key, roomId, current.window, current.room.createdAt);
        member = { accountId, socket, peer: randomUUID(), ...grant };
        table.peers.set(member.peer, member);
        occupied.set(accountId, member);
        roster(table);
        forward(table, { action: 'join', id: cmd.id, peer: member.peer, canSpeak: grant.canSpeak });
        return;
      }
      if (!member || !table || table.window !== current.window || member.binding !== grant.binding ||
          !table.peers.has(member.peer)) return stop(4001);
      if (!grant.canSpeak && (cmd.action === 'produce' || (cmd.action === 'connect' && cmd.direction === 'send'))) return stop(1008);
      if (cmd.action === 'listen') member.listenId = cmd.id;
      forward(table, { ...cmd, peer: member.peer });
    }
    socket.on('message', (raw, binary) => {
      if (binary || ++messages > 160 || ++queued > 80) return stop(1008);
      try {
        const cmd = voiceRequest.parse(JSON.parse(raw.toString()));
        if (cmd.id <= lastId) return stop(1008);
        lastId = cmd.id;
        chain = chain.then(() => handle(cmd)).catch(() => stop(1008)).finally(() => { queued--; });
      } catch { stop(1008); }
    });
  }

  const upgrade: NonNullable<WebSocketOptions['voiceUpgrade']> = (req, socket, head) => {
    const cookie = req.headers.cookie;
    socket.on('error', () => socket.destroy());
    void app.resolveSession(cookie).then(actor => {
      if (disposed || !actor) { socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); return; }
      wss.handleUpgrade(req, socket, head, ws => attach(ws, actor.id, cookie));
    }).catch(() => socket.destroy());
  };
  return { upgrade, access, dashboard, pause, save: policy.save, dispose() {
    disposed = true;
    clearInterval(heartbeat);
    unsubscribe();
    for (const id of conversations.rooms()) conversations.validate(id);
    for (const table of channels.values()) shutdown(table);
    for (const socket of wss.clients) socket.terminate();
    wss.close();
  } };
}
