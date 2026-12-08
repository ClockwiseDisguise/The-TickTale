import type { AbilityInstanceId } from '../status/status-effects.js';

interface Wait {
  readonly owners: ReadonlySet<AbilityInstanceId>;
  readonly targets: ReadonlySet<AbilityInstanceId>;
}

/** Dependencies are scoped to one game. Only the read that would close a cycle omits its pending identity. */
export function createSetupWaitGraph() {
  const waits = new Set<Wait>();

  function closesCycle(target: AbilityInstanceId, owners: ReadonlySet<AbilityInstanceId>): boolean {
    const seen = new Set<AbilityInstanceId>();
    const visit = (id: AbilityInstanceId): boolean => {
      if (owners.has(id)) return true;
      if (seen.has(id)) return false;
      seen.add(id);
      return [...waits].some(wait => wait.owners.has(id) && [...wait.targets].some(visit));
    };
    return visit(target);
  }

  return (pending: ReadonlyMap<AbilityInstanceId,Promise<void>>, owners?: ReadonlySet<AbilityInstanceId>) => {
    const omitted = new Set<AbilityInstanceId>();
    const targets = new Set<AbilityInstanceId>();
    for (const id of pending.keys()) {
      if (owners?.size && closesCycle(id,owners)) omitted.add(id);
      else targets.add(id);
    }
    if (!targets.size) return {omitted};
    const ready = Promise.race([...targets].map(id => pending.get(id)!));
    if (!owners?.size) return {omitted,ready};
    const wait = {owners,targets};
    waits.add(wait);
    return {omitted,ready:ready.finally(() => {waits.delete(wait);})};
  };
}
