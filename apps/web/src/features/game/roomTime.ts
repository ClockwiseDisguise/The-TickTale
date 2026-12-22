import { useSyncExternalStore } from 'react';

// One time source per workspace. Consumers subscribe to the value they display,
// so a timer tick does not invalidate the table, chat or other mounted panels.
export function createRoomTime(initial: number) {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    read: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    update(next: number) {
      if (current === next) return;
      current = next;
      for (const listener of listeners) listener();
    },
  };
}

export type RoomTime = number | Pick<ReturnType<typeof createRoomTime>, 'read' | 'subscribe'>;
const noSubscription = () => () => {};

export function readRoomTime(now: RoomTime) {
  return typeof now === 'number' ? now : now.read();
}

export function useRoomTime<T extends number | boolean | null>(now: RoomTime, select: (time: number) => T, enabled = true): T {
  return useSyncExternalStore(
    !enabled || typeof now === 'number' ? noSubscription : now.subscribe,
    () => select(readRoomTime(now)),
  );
}

export function useDeadlinePassed(now: RoomTime, deadline?: number) {
  return useRoomTime(now, time => deadline !== undefined && time >= deadline, deadline !== undefined);
}
