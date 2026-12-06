import { PROTOCOL_VERSION, serverMessageSchema } from '@ticktale/protocol';
import type { ChatMessagePayloadDto, ClientRequest, RemovalReason, SnapshotDto } from '@ticktale/protocol';

export class HttpFailure extends Error {
  constructor(message: string, readonly status: number, readonly code?: string, readonly retryAfterMs?: number) { super(message); }
}
export class RequestError extends Error {
  constructor(message: string, readonly code?: string) { super(message); }
}
const membershipEnded = (code: string | undefined) => code === 'not-member' || code === 'room-not-found' || code === 'room-closed';
const removalReason = (code: string | undefined): RemovalReason => code === 'room-not-found' || code === 'room-closed' ? 'closed' : 'kicked';
type UnauthorizedHandler = (failure: HttpFailure) => void;
let unauthorizedHandler: UnauthorizedHandler | null = null;
/** 会话失效只在下一次真实请求被拒时暴露，不做后台轮询。 */
export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void { unauthorizedHandler = handler; }
export async function http<T>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST', notifyUnauthorized = true, allowEmpty = false): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method, credentials: 'include', headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* non-JSON bodies are reported below */ }
  if (!response.ok) {
    const error = data && typeof data === 'object' && 'error' in data ? data.error : null;
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : undefined;
    const failure = new HttpFailure(error && typeof error === 'object' && 'message' in error ? String(error.message) : `请求失败（${response.status}），请重试。`, response.status, code, error && typeof error === 'object' && 'retryAfterMs' in error ? Number(error.retryAfterMs) : response.headers.get('Retry-After') ? Number(response.headers.get('Retry-After')) * 1000 : undefined);
    // 登录失败（invalid-credentials）不是会话失效，不能据此踢人。
    if (notifyUnauthorized && failure.status === 401 && (failure.code === 'unauthenticated' || failure.code === 'session-replaced')) unauthorizedHandler?.(failure);
    throw failure;
  }
  if (data === null) {
    // 204（如删除引用）没有响应体，调用方自己决定如何处理。
    if (allowEmpty && response.status === 204) return undefined as T;
    throw new HttpFailure(`服务响应异常（HTTP ${response.status}），请稍后重试或联系管理员。`, response.status);
  }
  return data as T;
}

type Pending = { resolve(value: unknown): void; reject(error: Error): void; timeout: ReturnType<typeof setTimeout> };
export type Request = ClientRequest extends infer R ? R extends ClientRequest ? Pick<R, 'type' | 'payload'> : never : never;

/** A connection has one owner. Closed/replaced sockets cannot deliver stale snapshots. */
export class Connection {
  private socket: WebSocket | null = null;
  private pending = new Map<string, Pending>();
  private retry: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;
  private sequence = -1;
  private attempt = 0;
  private operationFailures = new Set<string>();
  constructor(private readonly roomId: string, private readonly onSnapshot: (snapshot: SnapshotDto) => void,
    private readonly onStatus: (status: 'connecting' | 'connected' | 'disconnected') => void,
    private readonly onError: (message: string, kind?: 'operation') => void,
    private readonly onRemoved?: (reason: RemovalReason) => void,
    private readonly onChat?: (message: ChatMessagePayloadDto) => void) { this.connect(); }

  private connect() {
    if (this.disposed) return;
    this.onStatus('connecting');
    const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws`);
    this.socket = socket;
    this.sequence = -1;
    socket.onopen = () => {
      if (this.socket !== socket || this.disposed) return;
      void this.request({ type: 'session.get', payload: { roomId: this.roomId } }).then(result => {
        if (this.socket !== socket || this.disposed) return;
        // The full snapshot can also arrive as an event before this response.
        if (this.sequence < 0 && result && typeof result === 'object' && 'game' in result && 'room' in result) this.onSnapshot(result as SnapshotDto);
        this.attempt = 0;
        this.onStatus('connected');
      }).catch(error => {
        if (this.disposed || this.socket !== socket) return;
        if (error instanceof RequestError && membershipEnded(error.code)) { this.onRemoved?.(removalReason(error.code)); this.dispose(); return; }
        this.onError(error instanceof Error ? error.message : '恢复房间失败');
        socket.close(); // A failed restore must retry instead of remaining stuck in "connecting".
      });
    };
    socket.onmessage = event => {
      if (this.socket !== socket || this.disposed) return;
      let raw: unknown;
      try { raw = JSON.parse(String(event.data)); } catch { this.onError('收到异常消息，请稍后重试'); return; }
      const parsed = serverMessageSchema.safeParse(raw);
      if (!parsed.success) { this.onError('连接数据异常，请刷新页面后重试。'); return; }
      const message = parsed.data;
      if (message.kind === 'response') {
        const pending = this.pending.get(message.requestId);
        if (!pending) return;
        clearTimeout(pending.timeout); this.pending.delete(message.requestId);
        if (message.ok) pending.resolve(message.result); else pending.reject(new RequestError(message.error.message, message.error.code));
      } else if (message.kind === 'event' && 'roomId' in message && message.roomId === this.roomId) {
        if (message.type === 'operation.failed') {
          if (this.operationFailures.has(message.requestId)) return;
          this.operationFailures.add(message.requestId);
          this.onError(message.error.message, 'operation');
          const sequence = this.sequence;
          void this.request({ type: 'session.get', payload: { roomId: this.roomId } }).then(result => {
            if (!this.disposed && this.socket === socket && this.sequence === sequence) this.onSnapshot(result as SnapshotDto);
          }).catch(error => {
            if (this.disposed || this.socket !== socket) return;
            if (error instanceof RequestError && membershipEnded(error.code)) { this.onRemoved?.(removalReason(error.code)); this.dispose(); return; }
            this.onError(error instanceof Error ? error.message : '刷新失败');
          });
          return;
        }
        if (message.type === 'room.removed') { this.onRemoved?.(message.reason); this.dispose(); return; }
        socket.send(JSON.stringify({ version: PROTOCOL_VERSION, kind: 'ack', roomId: this.roomId, sequence: message.sequence }));
        if (message.type === 'chat.message') { this.onChat?.(message.payload); return; }
        if (message.type === 'session.updated' && message.sequence > this.sequence) {
          this.sequence = message.sequence; this.onSnapshot(message.payload);
        }
      }
    };
    socket.onclose = event => {
      if (this.socket !== socket || this.disposed) return;
      this.socket = null; this.rejectPending('连接已断开，请等待重连后再试。'); this.onStatus('disconnected');
      if (event.code === 1008) {
        // 服务端每次请求都会复核 Cookie；1008 表示会话已失效。用一次请求确认原因，
        // 401 由统一处理回到登录页；其他原因（如限流）按退避重连。
        void http('/auth/me').then(() => this.scheduleRetry(), error => {
          if (this.disposed) return;
          if (!(error instanceof HttpFailure) || error.status !== 401) this.scheduleRetry();
        });
        return;
      }
      this.scheduleRetry();
    };
    socket.onerror = () => { if (this.socket === socket) socket.close(); };
  }
  private scheduleRetry() {
    if (this.disposed) return;
    // Recover transient drops promptly; sustained failures still back off to 10s.
    const delay = this.attempt === 0 ? 200 : Math.min(1000 * 2 ** (this.attempt - 1), 10_000);
    this.attempt++;
    this.retry = setTimeout(() => this.connect(), delay);
  }
  request(request: Request): Promise<unknown> {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error('连接尚未就绪，请稍候重试。'));
    const requestId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { this.pending.delete(requestId); reject(new Error('请求超时，请核对当前状态后重试。')); }, 20_000);
      this.pending.set(requestId, { resolve, reject, timeout });
      try { socket.send(JSON.stringify({ ...request, version: PROTOCOL_VERSION, kind: 'request', requestId })); }
      catch { clearTimeout(timeout); this.pending.delete(requestId); reject(new Error('发送失败，请等待连接恢复。')); }
    });
  }
  private rejectPending(message: string) {
    for (const pending of this.pending.values()) { clearTimeout(pending.timeout); pending.reject(new Error(message)); }
    this.pending.clear();
  }
  dispose() {
    this.disposed = true; clearTimeout(this.retry); this.rejectPending('已离开房间');
    const socket = this.socket; this.socket = null; socket?.close();
  }
}
