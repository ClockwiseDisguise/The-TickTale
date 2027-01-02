import { PROTOCOL_VERSION, type LiveDraft, type SimulationOperation, type SimulationResponse, type SimulationState, type SnapshotDto } from '@ticktale/protocol';
import type { RemoteConnectionFactory } from '../game/adapter/createRemoteAdapter';

export const actorStorageKey = (ownerId: string, id: string) => `ticktale.single-player.actor:${ownerId}:${id}`;

type Execute = (id: string, operation: SimulationOperation) => Promise<SimulationResponse>;
type Observer = { snapshot: (snapshot: SnapshotDto) => void; status: (status: 'connecting' | 'connected' | 'disconnected') => void };
export interface SimulationView { state: SimulationState; selectedActorId: string; restarting: boolean; error: string; rewindVersion?: number }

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
  private liveQueue = Promise.resolve();
  private pendingDraft?: LiveDraft;
  private conflict?: Error;

  constructor(state: SimulationState, private readonly transport: Execute, selectedActorId = state.hostId, private readonly clientNow: () => number = Date.now) {
    this.clockReceivedAt = clientNow();
    this.view = { state, selectedActorId: state.mode !== 'live-storytelling' && state.actors.some(actor => actor.id === selectedActorId) ? selectedActorId : state.hostId, restarting: false, error: '' };
    if (!state.liveLocked) this.snapshots.set(state.hostId, state.snapshot);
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
    if (this.view.state.mode === 'live-storytelling') return;
    if (!this.view.state.actors.some(actor => actor.id === actorId)) return;
    this.publish({ selectedActorId: actorId, error: '' });
  }
  readPreparation = () => this.pendingDraft ?? this.view.state.liveDraft;
  savePreparation = (draft: LiveDraft) => {
    const { state } = this.view;
    if (this.disposed || this.view.restarting || !state.liveSave || this.conflict) return;
    this.pendingDraft = draft;
    void this.flushPreparation().catch(() => { /* The workspace shows the failure and keeps the draft for retry. */ });
  };
  flushPreparation = (): Promise<void> => this.enqueueLive(async () => {});

  // Reads share the queue so a poll cannot advance the editor's version between
  // sending a write and receiving its acknowledgement.
  private enqueueLive<T>(work: () => Promise<T>): Promise<T> {
    const id = this.view.state.id;
    const generation = this.generation;
    const result = this.liveQueue.then(async () => {
      if (this.disposed || id !== this.view.state.id || generation !== this.generation) throw new Error('对局进度已变更，请重新操作。');
      if (this.conflict) throw this.conflict;
      const draft = this.pendingDraft;
      if (draft) {
        try {
          await this.send({ type: 'prepare', draft }, this.view.state.hostId);
          if (this.pendingDraft === draft) this.pendingDraft = undefined;
        } catch (error) {
          if (!this.conflict) this.publish({ error: '开局配置尚未保存，将自动重试。' });
          throw error;
        }
      }
      return work();
    });
    this.liveQueue = result.then(() => {}, () => {});
    return result;
  }
  runLiveSave<T extends SimulationResponse>(command: () => Promise<T>, renamingCurrent = false): Promise<T> {
    return this.enqueueLive(async () => {
      const current = this.view.state.liveSave;
      const result = await command();
      const { state } = result;
      if (state && state.id === this.view.state.id) {
        // Editing a different save must never silently adopt a newer version of this editor's draft.
        if (current && state.liveSave && state.liveSave.version !== current.version
          && !(renamingCurrent && state.liveSave.version === current.version + 1)) throw this.versionConflict();
        this.accept(state, state.hostId, ++this.ticket);
      }
      return result;
    });
  }
  private versionConflict(message = '这份存档已在其他页面或设备更新，请重新加载后继续。'): Error {
    this.conflict = new Error(message);
    this.publish({ error: this.conflict.message });
    return this.conflict;
  }
  private async execute(id: string, operation: SimulationOperation) {
    const { state } = this.view;
    const version = state.liveSave?.version ?? state.liveDraw?.version;
    if (version === undefined || (operation.type === 'nightEyes' && state.mode === 'manual')) return this.transport(id, operation);
    if (operation.type === 'nightEyes') throw new Error('线下由玩家自行睁眼');
    if (operation.type === 'undo' && version !== operation.expectedVersion) throw new Error('对局进度已变更，请重新选择回退位置。');
    try {
      if (operation.type === 'snapshot' || operation.type === 'unlock') {
        const response = await this.transport(id, operation);
        const next = response.state?.liveSave ?? response.state?.liveDraw;
        if (next && next.version !== version) throw this.versionConflict();
        return response;
      }
      return await this.transport(id, { ...operation, expectedVersion: version });
    } catch (error) {
      if (error instanceof Error && 'status' in error && error.status === 404 && 'code' in error && error.code === 'room-not-found') {
        throw this.versionConflict('当前对局已切换、删除或服务已重启，请重新加载最新存档。');
      }
      if (error instanceof Error && 'status' in error && error.status === 409
        && (!('code' in error) || !error.code || error.code === 'version-conflict')) throw this.versionConflict();
      throw error;
    }
  }
  async live(operation: Extract<SimulationOperation, { type: 'draw' | 'undo' | 'rename' | 'act' | 'group' | 'finishVote' | 'reveal' | 'request' | 'lock' | 'unlock' }>) {
    const { state } = this.view;
    if (state.mode !== 'live-storytelling') throw new Error('请先进入线下说书');
    const result = await this.operation(operation, state.hostId);
    if (this.disposed || this.view.restarting || state.id !== this.view.state.id) throw new Error('本局已更换');
    return { state: this.view.state, result };
  }
  private async operation(operation: SimulationOperation, actorId: string): Promise<unknown> {
    if (this.disposed || this.view.restarting) throw new Error('对局正在重新开始，请稍候');
    if (this.view.state.mode === 'live-storytelling' || this.view.state.liveSave) return this.enqueueLive(() => this.send(operation, actorId));
    return this.send(operation, actorId);
  }
  private async send(operation: SimulationOperation, actorId: string): Promise<unknown> {
    const generation = this.generation;
    const id = this.view.state.id;
    const ticket = ++this.ticket;
    try {
      const response = await this.execute(id, operation);
      if (operation.type === 'prepare' && response.state?.id !== id) throw new Error('开局配置保存失败，请重新加载。');
      if (!this.disposed && generation === this.generation && (operation.type === 'undo' || (operation.type === 'draw' && operation.action.kind === 'rewind'))) {
        const next = response.state;
        if (!next?.liveSave || next.id !== id || next.liveSave.version !== (operation.expectedVersion ?? this.view.state.liveSave?.version ?? 0) + 1) throw this.versionConflict();
        // 原适配器按只增日志合并。旧监听器、排队中的写入和选人草稿都不能沿用。
        this.generation++;
        this.refreshes.clear();
        this.snapshots.clear();
        this.observers.clear();
        this.snapshots.set(actorId, next.snapshot);
        this.appliedTicket = ticket;
        this.clockReceivedAt = this.clientNow();
        this.publish({ rewindVersion: next.liveSave.version, state: next, error: '' });
      } else if (!this.disposed && generation === this.generation && response.state?.id === id) this.accept(response.state, actorId, ticket);
      return response.result;
    } catch (error) {
      if (!this.disposed && generation === this.generation) {
        const message = error instanceof Error ? error.message : '读取演练对局失败，请重试';
        if (operation.type === 'snapshot') {
          this.observers.get(actorId)?.forEach(observer => observer.status('disconnected'));
          if (this.view.selectedActorId === actorId) this.publish({ error: message });
        }
      }
      throw error;
    }
  }
  private accept(state: SimulationState, actorId: string, ticket: number) {
    // A locked projection deliberately omits the game. Never feed it to the
    // workspace as a transition to setup, or the host's drafts would be lost.
    if (state.liveLocked) {
      if (ticket >= this.appliedTicket) {
        this.actorTickets.set(actorId, ticket);
        this.appliedTicket = ticket;
        this.publish({ state, error: '' });
      }
      return;
    }
    if (ticket >= (this.actorTickets.get(actorId) ?? -1)) {
      // The first unlocked snapshot mounts the editor, which reads the draft synchronously.
      if (this.view.state.liveLocked) this.view = { ...this.view, state };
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
  async setNightEyes(actorId: string, night: number, open: boolean) {
    if (this.view.selectedActorId !== actorId || this.view.state.mode !== 'manual') return;
    await this.operation({ type: 'nightEyes', actorId, night, open }, actorId);
  }
  async progress(taskId: string) {
    const actorId = this.view.selectedActorId;
    await this.operation({ type: 'progress', taskId, actorId }, actorId);
  }
  async restart(keepTable = false) {
    if (this.disposed || this.view.restarting) return;
    if (this.view.state.mode === 'live-storytelling' || this.view.state.liveSave) return this.enqueueLive(() => this.restartNow(keepTable));
    return this.restartNow(keepTable);
  }
  private async restartNow(keepTable: boolean) {
    const id = this.view.state.id;
    const generation = ++this.generation;
    this.refreshes.clear();
    this.publish({ restarting: true, error: '' });
    try {
      const { state } = await this.execute(id, { type: 'restart', ...(keepTable && {keepTable}) });
      if (this.disposed || generation !== this.generation) return;
      if (!state) throw new Error('演练对局未能重新创建，请重试');
      this.snapshots.clear(); this.actorTickets.clear(); this.appliedTicket = 0;
      this.snapshots.set(state.hostId, state.snapshot);
      this.clockReceivedAt = this.clientNow();
      this.publish({ state, selectedActorId: state.hostId, restarting: false });
    } catch (error) {
      if (!this.disposed && generation === this.generation) this.publish({ restarting: false });
      throw error;
    }
  }
  connectionFactory(actorId: string): RemoteConnectionFactory {
    return (_roomId, snapshot, status) => {
      const rewindVersion = this.view.rewindVersion;
      const observer: Observer = { snapshot, status };
      const observers = this.observers.get(actorId) ?? new Set<Observer>();
      this.observers.set(actorId, observers); observers.add(observer);
      let disposed = false;
      queueMicrotask(() => {
        if (disposed || this.disposed || rewindVersion !== this.view.rewindVersion) return;
        const cached = this.snapshots.get(actorId);
        status(cached ? 'connected' : 'connecting');
        if (cached) snapshot(cached);
      });
      return {
        request: request => {
          if (disposed || this.disposed || rewindVersion !== this.view.rewindVersion) return Promise.reject(new Error('已离开当前身份'));
          return this.operation({ type: 'request', actorId, request: { ...request, kind: 'request', version: PROTOCOL_VERSION, requestId: crypto.randomUUID() } }, actorId);
        },
        dispose: () => { disposed = true; observers.delete(observer); if (!observers.size && this.observers.get(actorId) === observers) this.observers.delete(actorId); },
      };
    };
  }
  dispose() {
    this.observers.clear(); this.listeners.clear();
    const finish = () => { this.disposed = true; this.generation++; this.snapshots.clear(); };
    if (this.pendingDraft) void this.flushPreparation().then(finish, finish);
    else finish();
  }
}
