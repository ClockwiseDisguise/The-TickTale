import type { Alignment, Team } from '../domain/alignment.js';
import type { PlayerId } from '../domain/ids.js';
import type { RoleId } from '../domain/role.js';
import type { PerceivedPlayer, PlayerRef } from './player-ref.js';

export interface CandidateFilter {
  readonly team?: Team;
  readonly alignment?: Alignment;
  readonly role?: RoleId;
  readonly exclude?: readonly PlayerId[];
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
  candidates(filter?: CandidateFilter): Promise<readonly PlayerRef[]>;
}
