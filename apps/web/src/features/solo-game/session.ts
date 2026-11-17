import { PROTOCOL_VERSION, type ChatMessagePayloadDto, type SoloGameOperation, type SoloGameResponse, type SoloGameState, type SnapshotDto } from '@ticktale/protocol';
import { HttpFailure } from '../../shared/network';
import type { RemoteConnectionFactory } from '../game/adapter/createRemoteAdapter';

type Execute = (id: string, operation: SoloGameOperation) => Promise<SoloGameResponse>;
type Observer = { snapshot(snapshot: SnapshotDto): void; status(status: 'connecting' | 'connected' | 'disconnected'): void; chat?: (message: ChatMessagePayloadDto) => void };
export interface SoloGameView { state: SoloGameState; restarting: boolean; error: string; needsModel: boolean }
const chatKey = ({ gameId, channel, entry }: ChatMessagePayloadDto) => JSON.stringify([gameId, channel, entry.sender.accountId, entry.recipient?.accountId, entry.seq]);

/** A single account projection and chat cursor, shared by polling and room requests. */
export class SoloGameSession {
  private view: SoloGameView;
  private readonly listeners = new Set<() => void>();
  private readonly observers = new Set<Observer>();
  private readonly delivered = new Set<string>();
  private refreshPromise?: Promise<void>;
  private generation = 0;
  private ticket = 0;
  private appliedTicket = 0;
  private disposed = false;
  private clockReceivedAt: number;
  private lastPublicTypingAt = -Infinity;

  constructor(state: SoloGameState, private readonly execute: Execute, private readonly clientNow: () => number = Date.now) {
    this.view = { state, restarting: false, error: '', needsModel: false };
    this.clockReceivedAt = clientNow();
    state.chatEvents.forEach(event => this.delivered.add(chatKey(event)));
  }
  getSnapshot = (): SoloGameView => this.view;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  now = () => this.view.state.clockNow + Math.max(0, this.clientNow() - this.clockReceivedAt);
  private publish(patch: Partial<SoloGameView>) {
    if (this.disposed) return;
    this.view = { ...this.view, ...patch };
    this.listeners.forEach(listener => listener());
  }
  private async operation(operation: SoloGameOperation): Promise<unknown> {
    if (this.disposed || this.view.restarting) throw new Error('单人对局正在重新开始，请稍候');
    const { id } = this.view.state;
    const generation = this.generation;
    const ticket = ++this.ticket;
    try {
      const response = await this.execute(id, operation);
      if (!this.disposed && generation === this.generation) {
        if (!response.state || response.state.id !== id) throw new Error('单人对局已更新，请重试连接');
        this.accept(response.state, ticket);
      }
      return response.result;
    } catch (failure) {
      if (!this.disposed && generation === this.generation && ticket >= this.appliedTicket) {
        if (operation.type === 'snapshot') this.observers.forEach(observer => observer.status('disconnected'));
        this.publish({ error: failure instanceof Error ? failure.message : '读取单人对局失败，请重试', needsModel: failure instanceof HttpFailure && failure.code === 'ai-model-unavailable' });
      }
      throw failure;
    }
  }
  private accept(state: SoloGameState, ticket: number) {
    const cursor = Math.max(this.view.state.chatCursor, state.chatCursor);
    if (ticket >= this.appliedTicket) {
      this.appliedTicket = ticket;
      this.clockReceivedAt = this.clientNow();
      this.publish({ state: { ...state, chatCursor: cursor }, error: '', needsModel: false });
      this.observers.forEach(observer => {
        observer.snapshot(state.snapshot);
        if (!this.disposed && this.observers.has(observer)) observer.status('connected');
      });
    } else if (cursor !== this.view.state.chatCursor) this.publish({ state: { ...this.view.state, chatCursor: cursor } });
    for (const event of state.chatEvents) {
      const key = chatKey(event);
      if (this.delivered.has(key)) continue;
      this.delivered.add(key);
      this.observers.forEach(observer => observer.chat?.(event));
    }
  }
  /** Best-effort activity only: never apply its response projection or advance chat cursors. */
  notePublicTyping = (): void => {
    if (this.disposed || this.view.restarting) return;
    const now = this.clientNow();
    if (now - this.lastPublicTypingAt < 3_000) return;
    this.lastPublicTypingAt = now;
    try {
      void this.execute(this.view.state.id, { type: 'typing', channel: 'public' }).catch(() => {});
    } catch { /* A lost activity signal expires naturally on the server. */ }
  };
  refresh(): Promise<void> {
    if (this.refreshPromise) return this.refreshPromise;
    const promise = this.operation({ type: 'snapshot', afterChat: this.view.state.chatCursor }).then(() => {}).finally(() => {
      if (this.refreshPromise === promise) this.refreshPromise = undefined;
    });
    this.refreshPromise = promise;
    return promise;
  }
  async restart() {
    if (this.disposed || this.view.restarting) return;
    const generation = ++this.generation;
    const { id } = this.view.state;
    this.refreshPromise = undefined;
    this.publish({ restarting: true, error: '', needsModel: false });
    try {
      const { state } = await this.execute(id, { type: 'restart' });
      if (this.disposed || generation !== this.generation) return;
      if (!state) throw new Error('单人对局未能重新创建，请重试');
      this.observers.clear(); this.delivered.clear(); this.appliedTicket = 0;
      this.lastPublicTypingAt = -Infinity;
      state.chatEvents.forEach(event => this.delivered.add(chatKey(event)));
      this.clockReceivedAt = this.clientNow();
      this.publish({ state, restarting: false });
    } catch (failure) {
      if (!this.disposed && generation === this.generation) this.publish({ restarting: false, error: failure instanceof Error ? failure.message : '重新开始失败，请重试', needsModel: failure instanceof HttpFailure && failure.code === 'ai-model-unavailable' });
      throw failure;
    }
  }
  connectionFactory(): RemoteConnectionFactory {
    return (_roomId, snapshot, status, _error, _removed, chat) => {
      const id = this.view.state.id;
      const observer: Observer = { snapshot, status, chat };
      this.observers.add(observer);
      let disposed = false;
      const active = () => !disposed && !this.disposed && id === this.view.state.id;
      queueMicrotask(() => {
        if (!active()) return;
        snapshot(this.view.state.snapshot);
        if (!active()) return;
        status('connected');
        this.view.state.chatEvents.forEach(event => { if (active()) chat?.(event); });
      });
      return {
        request: request => {
          if (disposed || this.disposed || id !== this.view.state.id) return Promise.reject(new Error('已离开单人对局'));
          return this.operation({ type: 'request', afterChat: this.view.state.chatCursor, request: { ...request, kind: 'request', version: PROTOCOL_VERSION, requestId: crypto.randomUUID() } });
        },
        dispose: () => { disposed = true; this.observers.delete(observer); },
      };
    };
  }
  dispose() { this.disposed = true; this.generation++; this.observers.clear(); this.listeners.clear(); this.delivered.clear(); }
}
