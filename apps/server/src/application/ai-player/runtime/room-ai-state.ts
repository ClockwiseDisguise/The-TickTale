import { applyStatePatch, type PlayerState, type PlayerStatePatch, type StateScope } from '@ticktale/llm/player';

export interface SeatStateSnapshot {
  readonly revision: number;
  readonly state: PlayerState;
}

export interface SeatStateStore {
  read(): SeatStateSnapshot;
  commit(requestId: string, expectedRevision: number, patch: PlayerStatePatch): SeatStateSnapshot;
  dispose(): void;
}

export function createSeatStateStore(initial: PlayerState, scope: StateScope): SeatStateStore {
  const boundScope = structuredClone(scope);
  const accepted = new Set<string>();
  let current: SeatStateSnapshot | undefined = { revision: 0, state: structuredClone(initial) };
  function read() {
    if (!current) throw new Error('Seat state disposed');
    return structuredClone(current);
  }
  return {
    read,
    commit(requestId, revision, patch) {
      if (!current) throw new Error('Seat state disposed');
      if (accepted.has(requestId)) return read();
      if (revision !== current.revision) throw new Error('Seat state revision changed');
      const state = applyStatePatch(current.state, structuredClone(patch), boundScope);
      current = { state, revision: revision + 1 };
      accepted.add(requestId);
      return read();
    },
    dispose() {
      current = undefined;
      accepted.clear();
    },
  };
}
