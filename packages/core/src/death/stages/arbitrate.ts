import type { DeathIntent } from '../death-intent.js';
import type { PreventedDeath } from '../death-outcome.js';

/**
 * Whether the intent pierces every prevention (Architecture.md §6): the
 * Assassin's "they die, even if for any reason they would not".
 */
export function isPiercing(intent: DeathIntent): boolean {
  return intent.tags.includes('pierce');
}

export type DeathVerdict =
  | { readonly kind: 'proceed' }
  | { readonly kind: 'prevented'; readonly preventions: readonly PreventedDeath[] };

/**
 * Stage 2: a piercing intent voids the verdict — the death proceeds no matter
 * what stage 1 collected. The preventions are still consulted exactly as for
 * a non-piercing intent (hooks and their side effects alike): the
 * consultation must be indistinguishable from an honored immunity, or players
 * could tell a pierce apart — the same leak-prevention rule that keeps drunk
 * players in the night pipeline (Architecture.md §4/§6).
 *
 * A prevention whose acceptance triggers a replacement death (the Mayor-style
 * redirect) judges the pierce tag itself: under pierce its prevention is
 * void — the original target dies anyway — so submitting a replacement would
 * only add a death. The intent is in the hook's hands for exactly this kind
 * of judgment.
 */
export function arbitrateDeath(
  intent: DeathIntent,
  preventions: readonly PreventedDeath[],
): DeathVerdict {
  if (preventions.length > 0 && !isPiercing(intent)) {
    return { kind: 'prevented', preventions: [...preventions] };
  }
  return { kind: 'proceed' };
}
