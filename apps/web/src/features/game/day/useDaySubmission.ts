import { useEffect, useRef, useState } from 'react';
import type { RoomSnapshot } from '../model';

type Attempt<T> = {
  payload: T;
  status: 'pending' | 'sending' | 'accepted' | 'failed';
  failures: number;
};

/** Keep the same intent for retries, even when the card is reopened. */
export function useDaySubmission<T>(key: string, { network, resolving }: RoomSnapshot, read: (raw: unknown) => T | undefined, legacyKey?: string) {
  const failures = network.commandFailure ?? 0;
  const busy = network.busy || resolving;
  const previousError = useRef(network.error);
  const [attempt, setAttempt] = useState<Attempt<T> | undefined>(() => {
    try {
      const raw = JSON.parse(sessionStorage.getItem(key) ?? (legacyKey && sessionStorage.getItem(legacyKey)) ?? 'null');
      const payload = read(raw?.payload ?? raw);
      if (!payload) return;
      // Older cards stored just the payload, without a submission status.
      return {
        payload, failures: raw.failures ?? 0,
        status: raw.status ?? (network.error ? 'failed' : 'pending'),
      };
    } catch { return undefined; }
  });

  function save(next: Attempt<T>) {
    setAttempt(next);
    try { sessionStorage.setItem(key, JSON.stringify(next)); } catch { /* Keep the mounted card usable. */ }
  }

  function clear() {
    setAttempt(undefined);
    try {
      sessionStorage.removeItem(key);
      if (legacyKey && read(JSON.parse(sessionStorage.getItem(legacyKey) ?? 'null'))) sessionStorage.removeItem(legacyKey);
    } catch { /* The receipt is authoritative even without session storage. */ }
  }

  useEffect(() => {
    if (!attempt || attempt.status === 'accepted' || attempt.status === 'failed') return;
    // A request can be acknowledged while the room is still resolving it.
    // Once it finishes, later command failures must not reopen the card.
    if (failures > attempt.failures || (network.error && network.error !== previousError.current)) save({ ...attempt, status: 'failed' });
    else if (busy && attempt.status === 'pending') save({ ...attempt, status: 'sending' });
    else if (!busy && attempt.status === 'sending') save({ ...attempt, status: 'accepted' });
    previousError.current = network.error;
  }, [attempt, failures, busy, network.error]);

  function submit(payload: T, send: () => boolean) {
    previousError.current = network.error;
    save({ payload, failures, status: send() ? 'pending' : 'failed' });
  }

  return { payload: attempt?.payload, failed: attempt?.status === 'failed', submit, clear };
}
