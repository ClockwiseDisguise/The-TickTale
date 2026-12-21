import type { Alignment, Team } from '../domain/alignment.js';
import type { RoleId } from '../domain/role.js';
import type { PlayerRef } from '../domain/player-ref.js';
import type { PlayerStatus } from '../domain/status.js';
export type IdentityReading = 'role' | 'team' | 'alignment';
/** Consequence of an identity read, visible only to trusted plugins/storytellers. */
export type RegistrationPurpose = 'demonKillerInformation' | 'demonAmongTwo' | 'slayerShot' | 'firstNightInformation'
  | 'evilPairCount' | 'evilNeighborCount' | 'nominationTrigger' | 'executedRole' | 'selectedRole'
  | 'balloonistPrevious' | 'balloonistCandidate' | 'teamGuess';
export interface RegistrationQuery {
  readonly queryId?: string;
  readonly comparedRole?: RoleId;
  readonly authorityRevision?: string;
  readonly eventRecordId?: string;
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
  prepare(reads: readonly RegistrationRead[], options?: { readonly queryId?: string; readonly eventRecordId?: string }): Promise<RegistrationPlan>;
  commit(plan: RegistrationPlan, choices: readonly RegistrationPlanChoice[]): Promise<void>;
  identity(player: PlayerRef, reading: IdentityReading, purpose?: RegistrationPurpose, options?: { readonly queryId: string; readonly comparedRole?: RoleId }): Promise<RegisteredIdentity>;
  status(player: PlayerRef): Promise<PlayerStatus>;
  candidates(filter?: CandidateFilter): Promise<readonly PlayerRef[]>;
}
export interface RegistrationRead {
  readonly player: PlayerRef;
  readonly reading: IdentityReading;
  readonly purpose?: RegistrationPurpose;
}
export interface RegistrationScope extends RegistrationQuery {
  readonly actionId: string;
  readonly queryId: string;
  readonly authorityRevision: string;
}
export interface RegistrationPlanQuery {
  readonly id: string;
  readonly targetSeat: number;
  readonly reading: IdentityReading;
  readonly purpose?: RegistrationPurpose;
  readonly actual: RegisteredIdentity;
  readonly linkedAlternative?: RegisteredIdentity;
  readonly candidates: readonly RegisteredIdentity[];
  readonly scope: RegistrationScope;
}
export interface RegistrationPlan {
  readonly id: string;
  readonly revision: number;
  readonly authorityRevision: string;
  readonly queries: readonly RegistrationPlanQuery[];
}
export interface RegistrationPlanChoice {
  readonly queryId: string;
  readonly identity: RegisteredIdentity;
}
