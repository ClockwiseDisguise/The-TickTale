/** A mailbox consumed only by the owning ballot loop, never a second writer. */
export function createVotingInterruption<Request, Result>(execute: (request: Request) => Promise<Result>) {
  let active = false;
  let wake: (() => void) | undefined;
  let queued: { request: Request; resolve: (result: Result) => void; reject: (error: unknown) => void } | undefined;
  let processing = false;
  return {
    get available() { return active && !queued && !processing; },
    begin() { active = true; },
    end() {
      active = false;
      queued?.reject(new Error('voting checkpoint closed'));
      queued = undefined;
      wake?.();
    },
    enqueue(request: Request): Promise<Result> {
      if (!active || queued || processing) return Promise.reject(new Error('voting checkpoint unavailable'));
      return new Promise<Result>((resolve, reject) => { queued = { request, resolve, reject }; wake?.(); });
    },
    async wait<T>(ballot: Promise<T>): Promise<T> {
      // Capture rejection once even when interrupted repeatedly. No abandoned race
      // promise can consume a ballot or create an unhandled gateway rejection.
      const settled = ballot.then(value => ({ value }), error => ({ error }));
      for (;;) {
        if (queued) {
          const intent = queued; queued = undefined; processing = true;
          try { intent.resolve(await execute(intent.request)); }
          catch (error) { intent.reject(error); throw new Error('day interruption failed', { cause: error }); }
          finally { processing = false; }
        }
        const signal = new Promise<null>(resolve => { wake = () => resolve(null); });
        const result = await Promise.race([settled, signal]);
        wake = undefined;
        if (result === null) continue;
        if ('error' in result) throw result.error;
        return result.value;
      }
    },
  };
}
