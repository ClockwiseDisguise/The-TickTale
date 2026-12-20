import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { WebSocket, WebSocketServer } from 'ws';
import type { Application, WebSocketOptions } from '@ticktale/communication';
import type { RoomView } from '@ticktale/room';
import { voiceDelivery, voiceRequest, type VoiceControl, type VoiceEvent, type VoiceRequest } from '@ticktale/protocol/voice';
import type { ServerConfig } from '../../infrastructure/env.js';

interface Authority { room: RoomView; window: string }
type ReadRoom = (roomId: string) => Promise<Authority | undefined>;
interface Member {
  accountId: string;
  peer: string;
  canSpeak: boolean;
  binding: string;
  socket: WebSocket;
}
interface Table {
  roomId: string;
  window: string;
  link: WebSocket;
  peers: Map<string, Member>;
  pending: VoiceControl[];
  lastPong: number;
}

function permission(context: Authority | undefined, accountId: string) {
  const room = context?.room;
  const member = room?.members.find(m => m.accountId === accountId);
  if (!room || !member || member.ai) return;
  const host = room.storyteller.kind === 'human' && room.storyteller.accountId === accountId;
  return { canSpeak: host || member.seat !== null, binding: [member.joinedAt, member.seat, host].join('/') };
}

function send(socket: WebSocket, event: VoiceEvent) {
  if (socket.readyState !== WebSocket.OPEN) return;
  if (socket.bufferedAmount > 512 * 1024) return socket.terminate();
  socket.send(JSON.stringify(event));
}

// A control link owns exactly one public table. It carries no account identifiers.
export function createPublicVoice(app: Application, read: ReadRoom, config: NonNullable<ServerConfig['voice']>) {
  const tls = config.tls && { ca: readFileSync(config.tls.ca), cert: readFileSync(config.tls.cert), key: readFileSync(config.tls.key) };
  const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024, perMessageDeflate: false });
  const rooms = new Map<string, Table>();
  const occupied = new Map<string, Member>();
  let disposed = false;

  async function allowed(roomId: string) {
    if (!config.roomsFile) return !config.tls;
    try {
      const text = (await readFile(config.roomsFile, 'utf8')).trim();
      if (text === '*') return true;
      const ids = text.split(/\s+/);
      return ids.every(id => /^\d{6}$/.test(id)) && ids.includes(roomId);
    } catch { return false; }
  }

  function shutdown(table: Table, code = 1011) {
    if (rooms.get(table.roomId) !== table) return;
    rooms.delete(table.roomId);
    for (const m of table.peers.values()) {
      occupied.delete(m.accountId);
      m.socket.close(code);
    }
    table.peers.clear();
    table.link.terminate();
  }
  function forward(table: Table, command: VoiceControl) {
    if (rooms.get(table.roomId) !== table) return;
    const { link } = table;
    if (link.readyState === WebSocket.CONNECTING && table.pending.length < 128) {
      table.pending.push(command);
    } else if (link.readyState === WebSocket.OPEN && link.bufferedAmount < 1024 * 1024) {
      link.send(JSON.stringify(command));
    } else shutdown(table);
  }
  function openTable(roomId: string, window: string) {
    const link = new WebSocket(config.url, { ...tls, handshakeTimeout: 6000, perMessageDeflate: false, maxPayload: 65536 });
    const table: Table = { roomId, window, link, peers: new Map(), pending: [], lastPong: Date.now() };
    link.on('pong', () => { table.lastPong = Date.now(); });
    rooms.set(roomId, table);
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
          else send(member.socket, message);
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
    if (!table.peers.size) return shutdown(table);
    forward(table, { action: 'leave', peer: member.peer });
    roster(table);
  }
  async function validate(table: Table, renew = false) {
    try {
      if (renew && !await allowed(table.roomId)) return shutdown(table, 4003);
      const current = await read(table.roomId);
      if (!current || current.window !== table.window) return shutdown(table, 4001);
      for (const m of table.peers.values()) {
        if (permission(current, m.accountId)?.binding !== m.binding) remove(table, m, 4001);
      }
      if (renew && table.link.readyState === WebSocket.OPEN) {
        if (Date.now() - table.lastPong > 5000) return shutdown(table);
        table.link.ping();
        forward(table, { action: 'renew' });
      }
    } catch { shutdown(table, 4001); }
  }
  const unsubscribe = app.subscribe(roomId => {
    const table = rooms.get(roomId);
    if (table) void validate(table);
  });
  const heartbeat = setInterval(() => { for (const table of rooms.values()) void validate(table, true); }, 1000);
  heartbeat.unref();

  function attach(socket: WebSocket, accountId: string, cookie: string | undefined) {
    let table: Table | undefined;
    let member: Member | undefined;
    let lastId = 0;
    let alive = true;
    let messages = 0;
    let queued = 0;
    let chain = Promise.resolve();
    const stop = (code: number) => {
      if (table && member) remove(table, member, code);
      else socket.close(code);
    };
    const checkSession = async () => (await app.resolveSession(cookie))?.id === accountId;
    const timer = setInterval(() => {
      if (!member || !alive) return stop(1008);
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
      const roomId = cmd.action === 'join' ? cmd.roomId : table?.roomId;
      if (!roomId) return stop(1008);
      if (cmd.action === 'join' && !await allowed(roomId)) return stop(4003);
      const current = await read(roomId);
      if (socket.readyState !== WebSocket.OPEN || disposed) return;
      const grant = permission(current, accountId);
      if (!current || !grant) return stop(1008);
      if (cmd.action === 'join') {
        if (member) return stop(1008);
        if (occupied.has(accountId)) return stop(4002);
        const prior = rooms.get(roomId);
        if (prior && prior.window !== current.window) shutdown(prior, 4001);
        table = rooms.get(roomId) ?? openTable(roomId, current.window);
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
  return { upgrade, allowed, dispose() {
    disposed = true;
    clearInterval(heartbeat);
    unsubscribe();
    for (const table of rooms.values()) shutdown(table);
    for (const socket of wss.clients) socket.terminate();
    wss.close();
  } };
}
