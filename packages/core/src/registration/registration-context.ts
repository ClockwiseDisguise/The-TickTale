import type { Alignment, Team } from '../domain/alignment.js';
import type { RoleId } from '../domain/role.js';
import type { PlayerRef } from '../domain/player-ref.js';
import type { PlayerStatus } from '../domain/status.js';
export type IdentityReading = 'role' | 'alignment';
/** Consequence of an identity read, visible only to trusted plugins/storytellers. */
export type RegistrationPurpose = 'demonKillerInformation' | 'demonAmongTwo' | 'slayerShot' | 'firstNightInformation'
  | 'evilPairCount' | 'evilNeighborCount' | 'nominationTrigger' | 'executedRole' | 'selectedRole'
  | 'balloonistPrevious' | 'balloonistCandidate';
export interface RegistrationQuery {
  readonly askerSeat: number | null;
  readonly abilityRole?: RoleId;
  readonly abilityInstanceId?: string;
  readonly abilityMode?: 'actual' | 'simulated';
  readonly actionId?: string;
  readonly actionKey?: string;
  readonly purpose?: RegistrationPurpose;
  readonly targetSeat: number;
  readonly reading: IdentityReading;
}
export interface RegisteredIdentity { readonly seat: number; readonly role: RoleId; readonly team: Team; readonly alignment: Alignment; }
export interface CandidateFilter { readonly team?: Team; readonly alignment?: Alignment; readonly role?: RoleId; readonly exclude?: readonly number[]; readonly includeDead?: boolean; readonly purpose?: RegistrationPurpose; }
export interface RegistrationOption { readonly role?: RoleId; readonly team?: Team; readonly alignment?: Alignment; }
export interface RegistrationContext {
  identity(player: PlayerRef, reading: IdentityReading, purpose?: RegistrationPurpose): Promise<RegisteredIdentity>;
  status(player: PlayerRef): Promise<PlayerStatus>;
  candidates(filter?: CandidateFilter): Promise<readonly PlayerRef[]>;
}
