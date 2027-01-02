import type { IncomingMessage, Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { clientMessageSchema, PROTOCOL_VERSION, serverMessageSchema, type AccountProfileDto, type ClientRequest, type ServerResponse, type SnapshotDto } from '@ticktale/protocol';
import { publicError } from './errors.js';
import type { Application } from './ports.js';

export interface WebSocketOptions {
  readonly withRequest?: <T>(request: IncomingMessage, task: () => T) => T;
  readonly path?: string;
  readonly voiceUpgrade?: (request: IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) => void;
  readonly redeemTicket?: (ticket: string, channel: 'game' | 'voice', origin: string, cookie?: string) => string | undefined;
  readonly allowedOrigins?: readonly string[];
  readonly requestTtlMs?: number;
  readonly now?: () => number;
}

interface RoomSubscription {
  pending: number;
  confirmed: boolean;
  fingerprint?: string;
  revision: number;
  deferred?: true;
}
/** 传输层只保证信封字段符合协议；`result` 的具体形状由 `send()` 的 schema 校验兜底。 */
type ResponseEnvelope = Omit<Extract<ServerResponse, { ok: true }>, 'result'> & { readonly result: unknown };
type FailureEnvelope = Extract<ServerResponse, { ok: false }>;
type WireResponse = ResponseEnvelope | FailureEnvelope;

export function sameOrigin(request: IncomingMessage, allowedOrigins: readonly string[] = []): boolean {
  const origin = request.headers.origin;
  if (origin === undefined) return true; // non-browser clients carry no ambient browser authority
  try {
    const parsed = new URL(origin);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:')
      && parsed.origin === origin && (parsed.host === request.headers.host || allowedOrigins.includes(origin));
  } catch { return false; }
}

/** Shared across sockets: refresh/reconnect cannot replay an already accepted write. */
export function mountWebSocket(server: Server, app: Application, options: WebSocketOptions = {}): () => void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024, perMessageDeflate: false });
  const now = options.now ?? Date.now;
  const ttl = options.requestTtlMs ?? 10 * 60_000;
  const cache = new Map<string, { fingerprint: string; expires: number; response: Promise<WireResponse> }>();
  const connections = new Set<{ socket: WebSocket; request: IncomingMessage; accountId: string; rooms: Map<string, RoomSubscription>; sequences: Map<string, number>; chatRooms: Set<string>; chatDelivery: Promise<void>; dirty: Set<string>; refreshing: boolean }>();
  /** 建连鉴权已解析出账号；账号级推送先按它过滤，避免对全部连接做会话解析。 */
  const owners = new WeakMap<IncomingMessage, string>();
  let disposed = false;

  function send(socket: WebSocket, value: unknown): void {
    if (socket.readyState !== WebSocket.OPEN) return;
    if (socket.bufferedAmount > 1024 * 1024) { socket.close(1013, 'Slow connection'); return; }
    const checked = serverMessageSchema.safeParse(value);
    if (!checked.success) { socket.close(1011, 'Invalid server projection'); return; }
    socket.send(JSON.stringify(checked.data));
  }
  function failure(requestId: string, error: unknown): FailureEnvelope {
    return { version: PROTOCOL_VERSION, kind: 'response', requestId, ok: false, error: publicError(error) };
  }
  function nextSequence(connection: typeof connections extends Set<infer T> ? T : never, roomId: string): number {
    const sequence = (connection.sequences.get(roomId) ?? 0) + 1;
    connection.sequences.set(roomId, sequence);
    return sequence;
  }
  function pushSnapshot(connection: typeof connections extends Set<infer T> ? T : never, roomId: string,
    subscription: RoomSubscription, snapshot: SnapshotDto): void {
    const fingerprint = snapshotFingerprint(snapshot);
    if (subscription.fingerprint === fingerprint) return;
    subscription.fingerprint = fingerprint;
    subscription.revision++;
    send(connection.socket, { version: PROTOCOL_VERSION, kind: 'event', type: 'session.updated', roomId,
      sequence: nextSequence(connection, roomId), payload: snapshot });
  }
  function execute(actor: AccountProfileDto, request: ClientRequest): Promise<WireResponse> {
    return Promise.resolve().then(() => app.request(actor, request)).then(
      (result): ResponseEnvelope => ({ version: PROTOCOL_VERSION, kind: 'response', requestId: request.requestId, ok: true, result }),
      error => failure(request.requestId, error),
    );
  }
  async function perform(actor: AccountProfileDto, request: ClientRequest): Promise<WireResponse> {
    for (const [id, entry] of cache) if (entry.expires <= now()) cache.delete(id);
    // 日志与聊天历史每条都是新页，缓存只会堆到上限；在进入缓存逻辑前直接执行。
    // 绕过的是缓存：同一 requestId 重放会重新执行，也不做指纹校验（读请求，重放无副作用）；
    // 鉴权与 180/60s 限流仍在调用方照常生效。
    if (request.type === 'chat.history' || request.type === 'session.journal' || request.type === 'session.get' || request.type.startsWith('grimoire.')) return execute(actor, request);
    const key = `${actor.id}:${request.requestId}`;
    const fingerprint = canonical({ type: request.type, payload: request.payload });
    const previous = cache.get(key);
    if (previous) {
      if (previous.fingerprint !== fingerprint) return failure(request.requestId, { code: 'invalid-request' });
      if (request.type === 'room.get' || request.type === 'room.list' || request.type === 'room.mine'
        || request.type === 'room.getSetup' || request.type === 'room.getConfiguration') {
        // Reads must project the current authority, even when an id is reused after reconnect.
        return execute(actor, request);
      }
      return previous.response;
    }
    if (cache.size >= 10_000) return failure(request.requestId, { code: 'rate-limited' });
    const response = execute(actor, request);
    const entry = { fingerprint, expires: Number.POSITIVE_INFINITY, response };
    cache.set(key, entry);
    void response.then(() => { entry.expires = now() + ttl; });
    return response;
  }
  async function refresh(connection: typeof connections extends Set<infer T> ? T : never): Promise<void> {
    if (connection.refreshing) return;
    connection.refreshing = true;
    try {
      while (connection.dirty.size && connection.socket.readyState === WebSocket.OPEN) {
        const roomId = connection.dirty.values().next().value as string;
        connection.dirty.delete(roomId);
        const actor = await app.resolveSession(connection.request.headers.cookie);
        if (!actor) { connection.socket.close(1008, 'Authentication expired'); return; }
        try {
          const snapshot = await app.snapshot(actor, roomId);
          const subscription = connection.rooms.get(roomId);
          if (!subscription) continue;
          // Wait for the initial full read to establish this viewer's baseline. The
          // projection still runs now, so a genuine change during restoration is retained.
          if (!subscription.confirmed && subscription.pending > 0) subscription.deferred = true;
          else pushSnapshot(connection, roomId, subscription, snapshot);
        } catch (error) {
          const code = publicError(error).code;
          if (code === 'not-member' || code === 'room-not-found' || code === 'room-closed') {
            connection.rooms.delete(roomId);
            // 推送能力绑定本次成员身份：被踢/房间移除后必须重新读历史才能恢复聊天推送。
            connection.chatRooms.delete(roomId);
            const sequence = nextSequence(connection, roomId);
            const reason = code === 'not-member' ? 'kicked' : 'closed';
            send(connection.socket, { version: PROTOCOL_VERSION, kind: 'event', type: 'room.removed', roomId, sequence, reason });
          }
        }
      }
    } catch (error) { closeAuthentication(connection.socket, error); }
    finally { connection.refreshing = false; }
  }
  const unsubscribe = app.subscribe(roomId => {
    for (const connection of connections) if (connection.rooms.has(roomId)) {
      connection.dirty.add(roomId);
      void refresh(connection);
    }
  });
  /** 账号级事件只投递到该账号的连接，但仍逐个复核会话，被撤销的连接不能继续收到。 */
  const deliverToAccount = (accountId: string, deliver: (socket: WebSocket) => void): void => {
    for (const connection of connections) {
      if (connection.accountId !== accountId) continue;
      void app.resolveSession(connection.request.headers.cookie).then(actor => {
        if (!actor) { connection.socket.close(1008, 'Authentication expired'); return; }
        if (actor.id !== accountId) return;
        deliver(connection.socket);
      }).catch(error => closeAuthentication(connection.socket, error));
    }
  };
  const unsubscribeFailures = app.subscribeFailures(failure => {
    deliverToAccount(failure.actorId, socket => send(socket, {
      version: PROTOCOL_VERSION, kind: 'event', type: 'operation.failed',
      roomId: failure.roomId, requestId: failure.requestId, error: failure.error,
    }));
  });
  const unsubscribeAccountEvents = app.subscribeAccountEvents(accountEvent => {
    deliverToAccount(accountEvent.accountId, socket => send(socket, accountEvent.event));
  });
  /**
   * 聊天推送只在客户端成功读过一次历史后启用：旧版客户端不认识 chat.message，
   * 收到会当作协议不兼容。每次投递前复核会话与房间订阅，被撤销的会话不能继续收私聊。
   */
  const unsubscribeChat = app.subscribeChatEvents(chat => {
    const recipients = new Set(chat.recipients);
    for (const connection of connections) {
      if (!recipients.has(connection.accountId)) continue;
      if (!connection.rooms.has(chat.roomId) || !connection.chatRooms.has(chat.roomId)) continue;
      // 复核是异步的；按连接串行，避免后一条消息先于前一条投递。
      connection.chatDelivery = connection.chatDelivery.then(async () => {
        if (disposed) return;
        // 等待会话解析期间房间订阅可能已被撤销。
        if (!connection.rooms.has(chat.roomId) || !connection.chatRooms.has(chat.roomId)) return;
        const actor = await app.resolveSession(connection.request.headers.cookie);
        if (!actor) { connection.socket.close(1008, 'Authentication expired'); return; }
        if (actor.id !== connection.accountId) return;
        const sequence = nextSequence(connection, chat.roomId);
        send(connection.socket, {
          version: PROTOCOL_VERSION, kind: 'event', type: 'chat.message',
          roomId: chat.roomId, sequence,
          payload: { channel: chat.channel, entry: chat.entry },
        });
      }).catch(error => closeAuthentication(connection.socket, error));
    }
  });
  const upgrade = (request: IncomingMessage, socket: import('node:stream').Duplex, head: Buffer): void => {
    if (disposed) { socket.destroy(); return; }
    const voice = request.url === '/ws/voice' && request.headers.origin && options.voiceUpgrade;
    if ((!voice && request.url?.split('?')[0] !== (options.path ?? '/ws')) || !sameOrigin(request, options.allowedOrigins)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return;
    }
    const protocols = request.headers['sec-websocket-protocol'];
    if (protocols && options.redeemTicket) {
      const match = /^ticktale\.v1\s*,\s*ticket\.([A-Za-z0-9_-]{43})$/.exec(protocols);
      const origin = request.headers.origin;
      const cookie = match && origin && options.redeemTicket(match[1]!, voice ? 'voice' : 'game', origin, request.headers.cookie);
      if (!cookie) { socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); return; }
      // 只协商固定协议名。游戏、语音握手以及后续消息都继续复核原会话。
      request.headers['sec-websocket-protocol'] = 'ticktale.v1';
      request.headers.cookie = cookie;
    }
    if (voice) { voice(request, socket, head); return; }
    void app.resolveSession(request.headers.cookie).then(actor => {
      if (!actor) { socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); return; }
      owners.set(request, actor.id);
      if (!socket.destroyed) wss.handleUpgrade(request, socket, head, ws => wss.emit('connection', ws, request));
    }).catch(() => { socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n'); });
  };
  server.on('upgrade', upgrade);
  wss.on('connection', (socket, request) => {
    const accountId = owners.get(request);
    if (!accountId) { socket.close(1008, 'Authentication expired'); return; }
    const connection = { socket, request, accountId, rooms: new Map<string, RoomSubscription>(), sequences: new Map<string, number>(), chatRooms: new Set<string>(), chatDelivery: Promise.resolve(), dirty: new Set<string>(), refreshing: false };
    connections.add(connection);
    let windowStart = now();
    let messages = 0;
    socket.on('error', () => {});
    socket.on('close', () => connections.delete(connection));
    socket.on('message', (data, binary) => {
      if (binary) { socket.close(1003, 'JSON messages required'); return; }
      void (async () => {
        if (now() - windowStart > 60_000) { windowStart = now(); messages = 0; }
        if (++messages > 180) { socket.close(1008, 'Too many requests'); return; }
        let raw: unknown;
        try { raw = JSON.parse(data.toString()); } catch { send(socket, failure('invalid-request', { code: 'invalid-request' })); return; }
        const parsed = clientMessageSchema.safeParse(raw);
        if (!parsed.success) {
          const candidate = raw && typeof raw === 'object' && 'requestId' in raw ? raw.requestId : undefined;
          const requestId = typeof candidate === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(candidate) ? candidate : 'invalid-request';
          send(socket, failure(requestId, { code: 'invalid-request' })); return;
        }
        if (parsed.data.kind === 'ack') return;
        const actor = await app.resolveSession(request.headers.cookie);
        if (!actor) { socket.close(1008, 'Authentication expired'); return; }
        const subscriptionRoom = parsed.data.type === 'session.get' || parsed.data.type === 'room.get'
          ? parsed.data.payload.roomId : undefined;
        const chatRoom = parsed.data.type === 'chat.history' ? parsed.data.payload.roomId : undefined;
        const subscription = subscriptionRoom
          ? connection.rooms.get(subscriptionRoom) ?? { pending: 0, confirmed: false, revision: 0 } : undefined;
        const readRevision = subscription?.revision;
        // Subscribe before reading so changes during projection cannot fall into a gap.
        // Both the read and every push independently enforce current membership.
        if (subscriptionRoom && subscription) {
          subscription.pending++;
          connection.rooms.set(subscriptionRoom, subscription);
        }
        // 聊天历史成功即视为客户端支持 chat.message；失败回滚，不把旧客户端拉进推送。
        if (chatRoom) connection.chatRooms.add(chatRoom);
        const message = parsed.data;
        const response = await (options.withRequest
          ? options.withRequest(request, () => perform(actor, message)) : perform(actor, message));
        send(socket, response);
        if (chatRoom && response.ok !== true) connection.chatRooms.delete(chatRoom);
        if (subscriptionRoom && subscription) {
          subscription.pending--;
          if (typeof response !== 'object' || response === null || !('ok' in response) || response.ok !== true) {
            // Roll back only an unconfirmed subscription with no other reads in flight.
            // An older failed read must not undo a concurrent successful one.
            if (!subscription.confirmed && subscription.pending === 0 && connection.rooms.get(subscriptionRoom) === subscription) {
              connection.rooms.delete(subscriptionRoom);
              connection.dirty.delete(subscriptionRoom);
            }
          } else {
            subscription.confirmed = true;
            if (parsed.data.type === 'session.get' && subscription.revision === readRevision) {
              // A push that overtook this read owns the newer baseline; a late read
              // must never replace it and cause a duplicate hidden-progress frame.
              subscription.fingerprint = snapshotFingerprint(response.result as SnapshotDto);
            }
            if (subscription.deferred) {
              delete subscription.deferred;
              // Reproject after the initial response: overlapping reads may already
              // have delivered a snapshot newer than the deferred projection.
              connection.dirty.add(subscriptionRoom);
              void refresh(connection);
            }
            if (parsed.data.type === 'room.get') {
              // session.get already returned the full snapshot; room.get still needs one.
              connection.dirty.add(subscriptionRoom);
              void refresh(connection);
            }
          }
        }
      })().catch(error => closeAuthentication(socket, error));
    });
  });
  const heartbeat = setInterval(() => {
    for (const { socket } of connections) {
      if (socket.readyState === WebSocket.OPEN) socket.ping();
    }
  }, 30_000);
  heartbeat.unref();
  return () => {
    disposed = true; clearInterval(heartbeat); unsubscribe(); unsubscribeFailures(); unsubscribeAccountEvents(); unsubscribeChat(); server.off('upgrade', upgrade);
    for (const { socket } of connections) socket.terminate();
    wss.close(); cache.clear(); connections.clear();
  };
}

function snapshotFingerprint(snapshot: SnapshotDto): string {
  const { serverTime: _serverTime, ...visible } = snapshot;
  return canonical(visible);
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
}

function closeAuthentication(socket: WebSocket, error: unknown): void {
  if (publicError(error).code === 'session-replaced') socket.close(1008, 'session-replaced');
  else socket.close(1011, 'Session unavailable');
}
