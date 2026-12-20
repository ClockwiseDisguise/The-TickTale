import { UNLIMITED_VOTES, type Player } from '../../domain/player.js';

/**
 * Stage 3: applies the death to the authoritative record. `Player.alive` is
 * the death truth (Architecture.md §6/§7) — when and by what a player died is
 * event-log material carried by the intent's tags, not extra state here.
 *
 * Returns false when the target is already dead: the dead cannot die again,
 * and no trigger stage runs for them. The guard also covers the target dying
 * mid-resolution through a chain submitted between the arbitration and this
 * call.
 */
export function applyDeath(target: Player, secret = false): boolean {
  if (!target.alive) {
    return false;
  }
  target.alive = false;
  if (secret) {
    target.registeredAlive = true;
    target.votes = UNLIMITED_VOTES;
    return true;
  }
  // One death grants one one-shot dead-man vote (Architecture.md §5). The
  // already-dead guard above keeps a second death from re-granting it.
  target.votes = 1;
  return true;
}
