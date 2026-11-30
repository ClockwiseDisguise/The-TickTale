import { PROTOCOL_VERSION, type SimulationOperation, type SimulationResponse, type SimulationState, type SnapshotDto } from '@ticktale/protocol';
import type { RemoteConnectionFactory } from '../game/adapter/createRemoteAdapter';

type Execute = (id: string, operation: SimulationOperation) => Promise<SimulationResponse>;
type Observer = { snapshot: (snapshot: SnapshotDto) => void; status: (status: 'connecting' | 'connected' | 'disconnected') => void };
export interface SimulationView { state: SimulationState; selectedActorId: string; restarting: boolean; error: string }

/** One polling owner; every original room adapter remains bound to its own actor. */
export class SimulationSession {
  private view: SimulationView;
  private readonly listeners = new Set<() => void>();
  private readonly observers = new Map<string, Set<Observer>>();
  private readonly snapshots = new Map<string, SnapshotDto>();
  private readonly actorTickets = new Map<string, number>();
  private readonly refreshes = new Map<string, Promise<void>>();
  private generation = 0;
  private ticket = 0;
  private appliedTicket = 0;
  private disposed = false;
  private clockReceivedAt: number;

  constructor(state: SimulationState, private readonly execute: Execute, selectedActorId = state.hostId, private readonly clientNow: () => number = Date.now) {
    this.clockReceivedAt = clientNow();
    this.view = { state, selectedActorId: state.actors.some(actor => actor.id === selectedActorId) ? selectedActorId : state.hostId, restarting: false, error: '' };
    this.snapshots.set(state.hostId, state.snapshot);
  }
  getSnapshot = (): SimulationView => this.view;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  now = () => this.view.state.clockNow + Math.max(0, this.clientNow() - this.clockReceivedAt);
  private publish(patch: Partial<SimulationView>) {
    if (this.disposed) return;
    this.view = { ...this.view, ...patch };
    this.listeners.forEach(listener => listener());
  }
  selectActor(actorId: string) {
    if (!this.view.state.actors.some(actor => actor.id === actorId)) return;
    this.publish({ selectedActorId: actorId, error: '' });
  }
  private async operation(operation: SimulationOperation, actorId: string): Promise<unknown> {
    if (this.disposed || this.view.restarting) throw new Error('对局正在重新开始，请稍候');
    const generation = this.generation;
    const id = this.view.state.id;
    const ticket = ++this.ticket;
    try {
      const response = await this.execute(id, operation);
      if (!this.disposed && generation === this.generation && response.state?.id === id) this.accept(response.state, actorId, ticket);
      return response.result;
    } catch (error) {
      if (!this.disposed && generation === this.generation) {
        const message = error instanceof Error ? error.message : '读取演练对局失败，请重试';
        if (operation.type === 'snapshot') this.observers.get(actorId)?.forEach(observer => observer.status('disconnected'));
        if (this.view.selectedActorId === actorId) this.publish({ error: message });
      }
      throw error;
    }
  }
  private accept(state: SimulationState, actorId: string, ticket: number) {
    if (ticket >= (this.actorTickets.get(actorId) ?? -1)) {
      this.actorTickets.set(actorId, ticket);
      this.snapshots.set(actorId, state.snapshot);
      this.observers.get(actorId)?.forEach(observer => { observer.status('connected'); observer.snapshot(state.snapshot); });
    }
    if (ticket >= this.appliedTicket) {
      this.appliedTicket = ticket;
      this.clockReceivedAt = this.clientNow();
      const selectedActorId = state.actors.some(actor => actor.id === this.view.selectedActorId) ? this.view.selectedActorId : state.hostId;
      this.publish({ state, selectedActorId, error: '' });
    }
  }
  refresh(actorId = this.view.selectedActorId): Promise<void> {
    const existing = this.refreshes.get(actorId);
    if (existing) return existing;
    const promise = this.operation({ type: 'snapshot', actorId }, actorId).then(() => {}).finally(() => { if (this.refreshes.get(actorId) === promise) this.refreshes.delete(actorId); });
    this.refreshes.set(actorId, promise);
    return promise;
  }
  async advance(seconds: number) {
    const actorId = this.view.selectedActorId;
    await this.operation({ type: 'advance', seconds, actorId }, actorId);
  }
  async progress(taskId: string) {
    const actorId = this.view.selectedActorId;
    await this.operation({ type: 'progress', taskId, actorId }, actorId);
  }
  async restart() {
    if (this.disposed || this.view.restarting) return;
    const id = this.view.state.id;
    const generation = ++this.generation;
    this.refreshes.clear();
    this.publish({ restarting: true, error: '' });
    try {
      const { state } = await this.execute(id, { type: 'restart' });
      if (this.disposed || generation !== this.generation) return;
      if (!state) throw new Error('演练对局未能重新创建，请重试');
      this.snapshots.clear(); this.actorTickets.clear(); this.appliedTicket = 0;
      this.snapshots.set(state.hostId, state.snapshot);
      this.clockReceivedAt = this.clientNow();
      this.publish({ state, selectedActorId: state.hostId, restarting: false });
    } catch (error) {
      if (!this.disposed && generation === this.generation) this.publish({ restarting: false, error: error instanceof Error ? error.message : '重新开始失败，请重试' });
      throw error;
    }
  }
  connectionFactory(actorId: string): RemoteConnectionFactory {
    return (_roomId, snapshot, status) => {
      const observer: Observer = { snapshot, status };
      const observers = this.observers.get(actorId) ?? new Set<Observer>();
      this.observers.set(actorId, observers); observers.add(observer);
      let disposed = false;
      queueMicrotask(() => {
        if (disposed || this.disposed) return;
        const cached = this.snapshots.get(actorId);
        status(cached ? 'connected' : 'connecting');
        if (cached) snapshot(cached);
      });
      return {
        request: request => {
          if (disposed || this.disposed) return Promise.reject(new Error('已离开当前身份'));
          return this.operation({ type: 'request', actorId, request: { ...request, kind: 'request', version: PROTOCOL_VERSION, requestId: crypto.randomUUID() } }, actorId);
        },
        dispose: () => { disposed = true; observers.delete(observer); if (!observers.size) this.observers.delete(actorId); },
      };
    };
  }
  dispose() { this.disposed = true; this.generation++; this.observers.clear(); this.snapshots.clear(); this.listeners.clear(); }
}
