import type { Alignment } from '../domain/alignment.js';
import type { PlayerRef } from '../domain/player-ref.js';
import type { RoleId } from '../domain/role.js';
import type { Phase } from '../domain/phase.js';
import type { PluginContext } from '../plugin/plugin-context.js';

export interface InteractionDescription {
  readonly id: string;
  readonly participants: readonly RoleId[];
  readonly revision: string;
  readonly source: { readonly url: string; readonly checkedAt: string };
  readonly publicText: string;
  readonly support: 'automatic' | 'assisted' | 'unsupported';
}
export interface AttackDeclaration {
  readonly kind: 'attack' | 'charge' | 'pass';
  readonly targets: readonly number[];
  readonly selectedRole?: RoleId;
}
/** The complete binding path distinguishes the real host from borrowed and simulated abilities. */
export interface AbilityLineageEntry {
  readonly role: RoleId;
  readonly mode: 'actual' | 'simulated';
}
export interface AttackRecord extends AttackDeclaration {
  readonly id: string;
  readonly actionId: string;
  readonly batchId: string;
  readonly abilityInstanceId: string;
  readonly actor: number;
  readonly role: RoleId;
  readonly sourceRole: RoleId;
  /** Missing only for journal entries created before lineage recording. */
  readonly abilityLineage?: readonly AbilityLineageEntry[];
  /** Truthful living Demon seats at declaration time, including apparently dead Demons. */
  readonly livingDemonSeats?: readonly number[];
  readonly mode: 'actual' | 'simulated';
  readonly day: number;
  readonly night: number;
  readonly phase: Phase;
}
export interface MalfunctionEvidence {
  readonly ruleId: string;
  readonly seat: number;
  readonly reason: string;
  readonly certainty: 'automatic' | 'assisted';
  readonly actionIds: readonly string[];
}
export interface InteractionRoleChange {
  readonly target: PlayerRef;
  readonly before: RoleId;
  readonly after: RoleId;
  readonly beforeAlignment: Alignment;
  readonly previousInstanceId: string;
}
export interface GrimoireProjectionQuery {
  readonly observer: number;
  readonly abilityRole: string;
  readonly players: readonly import('../storyteller/decision-point.js').GrimoireSeat[];
}
export interface InteractionHooks {
  grimoireProjection?(ctx: PluginContext, query: GrimoireProjectionQuery): {denied?:true;players?:readonly import('../storyteller/decision-point.js').GrimoireSeat[]} | undefined;
  characterCandidates?(ctx: PluginContext, query: {readonly purpose:string;readonly candidates:readonly RoleId[]}): readonly RoleId[];
  forecastWakes?(ctx: PluginContext): readonly number[];
  informationCandidates?(ctx: PluginContext, query: {kind:'demon-killer';killer:PlayerRef}): Promise<readonly number[]>;
  retention?(ctx: PluginContext, target: PlayerRef): {persistAfterSourceDeath:boolean} | undefined;
  allowsSuccession?(ctx: PluginContext, query: {dying:PlayerRef;successor:PlayerRef}): boolean | undefined;
  allowsAlignmentChange?(ctx: PluginContext, target: PlayerRef, next: Alignment): boolean | undefined;
  /** Return true only when this policy updates a persistent constraint. */
  onRoleChanged?(ctx: PluginContext, event: InteractionRoleChange): Promise<boolean | void>;
  malfunctions?(ctx: PluginContext): Promise<readonly MalfunctionEvidence[]>;
}
export interface InteractionRule extends InteractionDescription { readonly hooks: InteractionHooks }
export interface InteractionRegistry {
  readonly version: string;
  get(id: string): InteractionRule | undefined;
  all(): readonly InteractionRule[];
  forScript(roles: readonly RoleId[]): readonly InteractionDescription[];
}
export interface InteractionContext {
  projectGrimoire(query: GrimoireProjectionQuery): readonly import('../storyteller/decision-point.js').GrimoireSeat[] | undefined;
  characterCandidates(query: {readonly purpose:string;readonly candidates:readonly RoleId[]}): readonly RoleId[];
  forecastWakes(): readonly number[];
  informationCandidates(query: {kind:'demon-killer';killer:PlayerRef}): Promise<readonly number[]>;
  retention(target: PlayerRef): {persistAfterSourceDeath:boolean};
  allowsSuccession(query: {dying:PlayerRef;successor:PlayerRef}): boolean;
  allowsAlignmentChange(target: PlayerRef, next: Alignment): boolean;
  afterRoleChange(event: InteractionRoleChange): Promise<void>;
  malfunctions(): Promise<readonly MalfunctionEvidence[]>;
}
