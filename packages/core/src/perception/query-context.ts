import type { Alignment, Team } from '../domain/alignment.js';
import type { RoleId } from '../domain/role.js';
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
  candidates(filter?: CandidateFilter): Promise<readonly PlayerRef[]>;
}
