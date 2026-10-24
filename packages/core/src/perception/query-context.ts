import type { Alignment, Team } from '../domain/alignment.js';
import type { RoleId } from '../domain/role.js';
import type { PlayerStatus } from '../domain/status.js';
import type { PerceivedPlayer, PlayerRef, TruePlayer } from './player-ref.js';

export interface CandidateFilter {
  readonly team?: Team;
  readonly alignment?: Alignment;
  readonly role?: RoleId;
  readonly exclude?: readonly number[];
  readonly includeDead?: boolean;
}

/** One registration the storyteller may choose for a player. */
export interface RegistrationOption {
  readonly role?: RoleId;
  readonly team?: Team;
  readonly alignment?: Alignment;
}

export interface QueryContext {
  perceive(player: PlayerRef): Promise<PerceivedPlayer>;
  /**
   * The authoritative record behind a seat, no registration rules applied —
   * the truth-bearing counterpart of `perceive`. Character-text conditions
   * ("if demon") are judged by the calling plugin against this; the drunk/
   * poisoned status wrapper (Architecture.md §7) may still intercept it.
   */
  truePerceive(player: PlayerRef): Promise<TruePlayer>;
  /**
   * The condition an ability sees for this seat: alive / drunk / poisoned as
   * *registered*, not necessarily as stored — the host routes the query to
   * the asked player's character plugin (hooks.onStatusQuery), which answers
   * instead of the truth. Whether a drunk or poisoned asker sees a distorted
   * answer on top is the status wrapper's job (Architecture.md §7). Querying
   * oneself takes this same path: it is the registered view through the
   * owner's own responder, never a privileged truth — there is deliberately
   * no separate self channel.
   */
  status(player: PlayerRef): Promise<PlayerStatus>;
  /**
   * The authoritative condition behind a seat, no registration rules applied
   * — the truth-bearing counterpart of `status`, read from the same place
   * the storyteller view projects (`statusOf`). For first-party plugins whose
   * ability genuinely needs the truth; the drunk/poisoned status wrapper may
   * still intercept it. Self truth is not offered: `ctx.self` carries no
   * malady status on purpose (Architecture.md §7, three audiences).
   */
  trueStatus(player: PlayerRef): Promise<PlayerStatus>;
  candidates(filter?: CandidateFilter): Promise<readonly PlayerRef[]>;
}
