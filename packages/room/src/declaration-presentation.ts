import type { PublicClaim } from '@ticktale/core';

export type DeclarationPresentation = {
  readonly id: string; readonly actor: number; readonly claim: PublicClaim;
  readonly startedAt: number; readonly revealAt: number;
} & ({ readonly stage: 'revealing'; readonly resultText?: never }
  | { readonly stage: 'revealed'; readonly resultText: string });

/** One server clock gates all public outlets; client animations never settle the action. */
export function createDeclarationPresentation(now: () => number, changed: () => void, immediate = false) {
  let current: DeclarationPresentation | undefined;
  let release: (() => void) | undefined;
  let reject: ((error: Error) => void) | undefined;
  return {
    get current() { return current ? structuredClone(current) : undefined; },
    async reveal(id: string, actor: number, claim: PublicClaim, resultText: string): Promise<void> {
      const startedAt = now();
      if (immediate) {
        current = { id, actor, claim: structuredClone(claim), stage: 'revealed', startedAt, revealAt: startedAt, resultText };
        return;
      }
      current = { id, actor, claim: structuredClone(claim), stage: 'revealing', startedAt, revealAt: startedAt + 2250 };
      changed();
      await new Promise<void>((done, cancel) => { release = done; reject = cancel; });
      current = { ...current, stage: 'revealed', resultText };
      release = undefined; reject = undefined;
    },
    tick() { if (current?.stage === 'revealing' && now() >= current.revealAt) release?.(); },
    close() { reject?.(new Error('Declaration presentation cancelled')); release = undefined; reject = undefined; },
  };
}
