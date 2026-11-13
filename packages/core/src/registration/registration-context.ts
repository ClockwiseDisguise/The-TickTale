import type { Alignment, Team } from '../domain/alignment.js';
import type { RoleId } from '../domain/role.js';
import type { PlayerRef } from '../domain/player-ref.js';
import type { PlayerStatus } from '../domain/status.js';
export type IdentityReading = 'role' | 'alignment';
export interface RegisteredIdentity { readonly seat: number; readonly role: RoleId; readonly team: Team; readonly alignment: Alignment; }
export interface CandidateFilter { readonly team?: Team; readonly alignment?: Alignment; readonly role?: RoleId; readonly exclude?: readonly number[]; readonly includeDead?: boolean; }
export interface RegistrationOption { readonly role?: RoleId; readonly team?: Team; readonly alignment?: Alignment; }
export interface RegistrationContext {
  identity(player: PlayerRef, reading: IdentityReading): Promise<RegisteredIdentity>;
  status(player: PlayerRef): Promise<PlayerStatus>;
  candidates(filter?: CandidateFilter): Promise<readonly PlayerRef[]>;
}
