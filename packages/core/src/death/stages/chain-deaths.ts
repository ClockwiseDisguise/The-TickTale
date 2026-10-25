import type { PlayerRef } from '../../perception/player-ref.js';
import type { DeathIntent } from '../death-intent.js';
import type { DeathOutcome, PreventedDeath } from '../death-outcome.js';

/**
 * Stage 5 bookkeeping for one in-flight death resolution (Architecture.md §6).
 *
 * Chains are not a separate pass: any intent a hook or a prevention passive
 * submits while this resolution is active — through `ctx.kill`, which re-enters
 * the resolver — resolves recursively right there, and its frame records what
 * came back. The frame captures:
 *
 * - `chains` — every intent submitted *directly* during this resolution, with
 *   its outcome. A child's own chains are recorded on the child's frame; the
 *   parent sees only the child, and the child's deaths propagate up through
 *   `deaths`.
 * - `deaths` — every death applied during this resolution, in chronological
 *   order: this intent's own death first (stage 3), then chain deaths spliced
 *   in exactly where their frames completed. The list reads as a timeline.
 */
export interface ChainFrame {
  readonly chains: ChainChild[];
  readonly deaths: PlayerRef[];
}

export interface ChainChild {
  readonly intent: DeathIntent;
  readonly outcome: DeathOutcome;
}

export function openChainFrame(): ChainFrame {
  return { chains: [], deaths: [] };
}

/**
 * Splices a completed chain resolution into its parent frame: the child's
 * deaths (its own and its descendants') continue the parent's timeline at the
 * point of submission, and the child joins the parent's direct chains.
 */
export function absorbChain(parent: ChainFrame, child: ChainChild): void {
  parent.chains.push(child);
  parent.deaths.push(...child.outcome.actuallyDied);
}

/**
 * Folds the frame into the outcome of the intent it was opened for.
 * `preventedBy` describes only this intent — a chain's own prevention stays in
 * the chain's outcome, reachable through `chainTriggered`.
 */
export function foldChainOutcome(
  frame: ChainFrame,
  preventedBy: readonly PreventedDeath[],
): DeathOutcome {
  return {
    actuallyDied: frame.deaths,
    preventedBy,
    chainTriggered: frame.chains.map((child) => child.intent),
  };
}
