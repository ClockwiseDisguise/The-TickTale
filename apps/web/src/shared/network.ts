import { serverText } from './i18n';
import { PROTOCOL_VERSION, serverMessageSchema } from '@ticktale/protocol';
import type { ChatMessagePayloadDto, ClientRequest, RemovalReason, SnapshotDto } from '@ticktale/protocol';
import { http, HttpFailure } from './http';
import { socketProtocols } from './socketTicket';
export { http, HttpFailure, setUnauthorizedHandler } from './http';

export class RequestError extends Error {
  constructor(message: string, readonly code?: string) { super(serverText(message, code)); }
}
const membershipEnded = (code: string | undefined) => code === 'not-member' || code === 'room-not-found' || code === 'room-closed';
const removalReason = (code: string | undefined): RemovalReason => code === 'room-not-found' || code === 'room-closed' ? 'closed' : 'kicked';

type Pending = { resolve(value: unknown): void; reject(error: Error): void; timeout: ReturnType<typeof setTimeout> };
export type Request = ClientRequest extends infer R ? R extends ClientRequest ? Pick<R, 'type' | 'payload'> : never : never;

/** A connection has one owner. Closed/replaced sockets cannot deliver stale snapshots. */
export class Connection {
  private socket: WebSocket | null = null;
  private pending = new Map<string, Pending>();
  private retry: ReturnType<typeof setTimeout> | undefined;
  private authRequest?: AbortController;
  private disposed = false;
  private sequence = -1;
  private attempt = 0;
  private operationFailures = new Set<string>();
  constructor(private readonly roomId: string, private readonly onSnapshot: (snapshot: SnapshotDto) => void,
    private readonly onStatus: (status: 'connecting' | 'connected' | 'disconnected') => void,
    private readonly onError: (message: string, kind?: 'operation') => void,
    private readonly onRemoved?: (reason: RemovalReason) => void,
    private readonly onChat?: (message: ChatMessagePayloadDto) => void) { this.connect(); }

  private connect(protocols?: string[]) {
    if (this.disposed) return;
    this.onStatus('connecting');
    const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws`, protocols);
    const direct = !protocols;
    let opened = false;
    this.socket = socket;
    this.sequence = -1;
    socket.onopen = () => {
      if (this.socket !== socket || this.disposed) return;
      opened = true;
      void this.request({ type: 'session.get', payload: { roomId: this.roomId } }).then(result => {
        if (this.socket !== socket || this.disposed) return;
        // The full snapshot can also arrive as an event before this response.
        if (this.sequence < 0 && result && typeof result === 'object' && 'game' in result && 'room' in result) this.onSnapshot(result as SnapshotDto);
        this.attempt = 0;
        this.onStatus('connected');
      }).catch(error => {
        if (this.disposed || this.socket !== socket) return;
        if (error instanceof RequestError && membershipEnded(error.code)) { this.onRemoved?.(removalReason(error.code)); this.dispose(); return; }
        this.onError(error instanceof Error ? error.message : serverText('恢复房间失败'));
        socket.close(); // A failed restore must retry instead of remaining stuck in "connecting".
      });
    };
    socket.onmessage = event => {
      if (this.socket !== socket || this.disposed) return;
      let raw: unknown;
      try { raw = JSON.parse(String(event.data)); } catch { this.onError(serverText('收到异常消息，请稍后重试')); return; }
      const parsed = serverMessageSchema.safeParse(raw);
      if (!parsed.success) { this.onError(serverText('连接数据异常，请刷新页面后重试。')); return; }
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
          this.onError(serverText(message.error.message, message.error.code), 'operation');
          const sequence = this.sequence;
          void this.request({ type: 'session.get', payload: { roomId: this.roomId } }).then(result => {
            if (!this.disposed && this.socket === socket && this.sequence === sequence) this.onSnapshot(result as SnapshotDto);
          }).catch(error => {
            if (this.disposed || this.socket !== socket) return;
            if (error instanceof RequestError && membershipEnded(error.code)) { this.onRemoved?.(removalReason(error.code)); this.dispose(); return; }
            this.onError(error instanceof Error ? error.message : serverText('刷新失败'));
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
      this.socket = null; this.rejectPending(serverText('连接已断开，请等待重连后再试。')); this.onStatus('disconnected');
      if (event.code === 1008) {
        // 服务端每次请求都会复核 Cookie；1008 表示会话已失效。用一次请求确认原因，
        // 401 由统一处理回到登录页；其他原因（如限流）按退避重连。
        this.authRequest = new AbortController();
        void http('/auth/me', undefined, 'GET', true, false, this.authRequest.signal).then(() => this.scheduleRetry(), error => {
          if (this.disposed) return;
          if (!(error instanceof HttpFailure) || error.status !== 401) this.scheduleRetry();
        });
        return;
      }
      this.scheduleRetry(!opened && direct);
    };
    socket.onerror = () => { if (this.socket === socket) socket.close(); };
  }
  private scheduleRetry(useTicket = false) {
    if (this.disposed) return;
    // Recover transient drops promptly; sustained failures still back off to 10s.
    const delay = this.attempt === 0 ? 200 : Math.min(1000 * 2 ** (this.attempt - 1), 10_000);
    this.attempt++;
    this.retry = setTimeout(() => {
      if (!useTicket) return this.connect();
      this.authRequest = new AbortController();
      void socketProtocols('game', this.authRequest).then(protocols => this.connect(protocols), error => {
        if (!(error instanceof HttpFailure) || error.status !== 401) this.scheduleRetry();
      });
    }, delay);
  }
  request(request: Request): Promise<unknown> {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error(serverText('连接尚未就绪，请稍候重试。')));
    const requestId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { this.pending.delete(requestId); reject(new Error(serverText('请求超时，请核对当前状态后重试。'))); }, 20_000);
      this.pending.set(requestId, { resolve, reject, timeout });
      try { socket.send(JSON.stringify({ ...request, version: PROTOCOL_VERSION, kind: 'request', requestId })); }
      catch { clearTimeout(timeout); this.pending.delete(requestId); reject(new Error(serverText('发送失败，请等待连接恢复。'))); }
    });
  }
  private rejectPending(message: string) {
    for (const pending of this.pending.values()) { clearTimeout(pending.timeout); pending.reject(new Error(message)); }
    this.pending.clear();
  }
  dispose() {
    this.disposed = true; clearTimeout(this.retry); this.authRequest?.abort(); this.rejectPending(serverText('已离开房间'));
    const socket = this.socket; this.socket = null; socket?.close();
  }
}
