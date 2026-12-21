import type { Alignment } from '../domain/alignment.js';
import type { PlayerRef } from '../domain/player-ref.js';
import type { RoleId } from '../domain/role.js';
import type { Phase } from '../domain/phase.js';
import type { PluginContext } from '../plugin/plugin-context.js';
import type { DeathEvent, ExecutionEvent, GameVerdict, WinCheckEvent } from '../plugin/hooks.js';
import type { SetupCandidateView } from '../plugin/character-plugin.js';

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
  /** A confirmed normal action is distinct from missing evidence. */
  readonly certainty: 'automatic' | 'assisted' | 'normal';
  readonly actionIds: readonly string[];
}
export interface InteractionRoleChange {
  readonly target: PlayerRef;
  readonly before: RoleId;
  readonly after: RoleId;
  readonly beforeAlignment: Alignment;
  readonly previousInstanceId: string;
  readonly silencedSeats?: readonly number[];
}
export interface GrimoireProjectionQuery {
  readonly observer: number;
  readonly abilityRole: string;
  readonly players: readonly import('../storyteller/decision-point.js').GrimoireSeat[];
}
/** Synchronous read-only view. Mutation validators see the complete proposed table and its providers. */
export type RoleChangePolicyContext = Pick<PluginContext,
  'ability' | 'self' | 'players' | 'grantedAbilities' | 'scriptRoles' | 'clock' | 'inPreSetup' |
  'abilityInstanceIdFor' | 'abilityProviders' | 'abilityIsEffective' | 'demonHolder'
> & { readonly gameFlags: Pick<PluginContext['gameFlags'],'get'> };

export type InteractionEvent =
  | {readonly type: 'night' | 'reconcile'}
  | {readonly type: 'abilityLost'; readonly event: import('../plugin/hooks.js').AbilityLostEvent}
  | {readonly type: 'statusChanged'; readonly event: import('../plugin/hooks.js').StatusChangedEvent}
  | {readonly type: 'executionCommitted'; readonly event: import('../plugin/hooks.js').ExecutionCommittedEvent}
  | {readonly type: 'voteSettlement'; readonly event: import('../plugin/hooks.js').VoteDraft}
  | {readonly type: 'otherDeath'; readonly event: DeathEvent}
  | {readonly type: 'roleChanged'; readonly event: import('../plugin/hooks.js').RoleChangeEvent};

export interface DeathQualificationQuery {
  readonly purpose: string;
  readonly target: PlayerRef;
}

export interface PlayerChoiceQuery {
  readonly chooserSeat: number;
  readonly candidates: readonly PlayerRef[];
  readonly count: number;
}

export interface InteractionHooks {
  onEvent?(ctx: PluginContext, event: InteractionEvent): void | Promise<void>;
  informationPrerequisite?(ctx: PluginContext, kind: string): boolean | undefined;
  preventsChoiceRedirect?(ctx: PluginContext, purpose: string, sourceRole: RoleId): boolean;
  allowsAnnouncement?(ctx: PluginContext, kind: string): boolean | undefined;
  persistentProtection?(ctx: PluginContext): boolean | undefined;
  allowsImmediateExecution?(ctx: PluginContext, event: import('../plugin/hooks.js').PostVoteEvent): boolean | undefined;
  onTargetsChosen?(ctx: PluginContext, targets: readonly PlayerRef[]): Promise<void>;
  setupAllowed?(view: SetupCandidateView): boolean;
  allowsRoleChange?(ctx: RoleChangePolicyContext, target: PlayerRef, nextRole: RoleId): boolean | undefined;
  allowsDuplicateRole?(ctx: RoleChangePolicyContext, query: {readonly target: PlayerRef; readonly role: RoleId}): boolean | undefined;
  onExecution?(ctx: PluginContext, event: ExecutionEvent): Promise<void>;
  playerChoiceCandidates?(ctx: PluginContext, query: {readonly candidates: readonly PlayerRef[]; readonly count?: number}): readonly PlayerRef[] | undefined;
  requiredPlayerSeats?(ctx: PluginContext, query: PlayerChoiceQuery): readonly number[] | undefined;
  validatePlayerChoice?(ctx: PluginContext, targets: readonly PlayerRef[]): boolean | undefined;
  alignmentDecision?(ctx: PluginContext, query: {readonly target: PlayerRef; readonly alignment: Alignment}): Promise<Alignment | undefined>;
  onAbilityAcquired?(ctx: PluginContext): Promise<void>;
  /** A positive match describes why this target qualifies. It never predicts the final death. */
  qualifiesDeath?(ctx: RoleChangePolicyContext, query: DeathQualificationQuery): boolean | { readonly reason: string } | undefined;
  interceptDeathLink?(ctx: PluginContext, event: DeathEvent): Promise<boolean>;
  winCondition?(ctx: PluginContext, event: WinCheckEvent): Promise<GameVerdict | 'defer' | null>;
  roleChangeTarget?(ctx: PluginContext, query: { readonly target: PlayerRef; readonly role: RoleId }): Promise<PlayerRef | undefined>;
  grimoireProjection?(ctx: PluginContext, query: GrimoireProjectionQuery): {denied?:true;players?:readonly import('../storyteller/decision-point.js').GrimoireSeat[]} | undefined;
  characterCandidates?(ctx: PluginContext, query: {readonly purpose:string;readonly candidates:readonly RoleId[]}): readonly RoleId[];
  forecastWakes?(ctx: PluginContext): readonly number[];
  informationCandidates?(ctx: PluginContext, query: {kind:'demon-killer';killer:PlayerRef}): Promise<readonly number[]>;
  retention?(ctx: PluginContext, target: PlayerRef): {persistAfterSourceDeath:boolean} | undefined;
  allowsSuccession?(ctx: PluginContext, query: {dying:PlayerRef;successor:PlayerRef;event?:DeathEvent}): boolean | undefined;
  allowsAlignmentChange?(ctx: RoleChangePolicyContext, target: PlayerRef, next: Alignment): boolean | undefined;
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
  emit(event: InteractionEvent): Promise<void>;
  informationPrerequisite(kind: string): boolean | undefined;
  preventsChoiceRedirect(purpose: string, sourceRole: RoleId): boolean;
  allowsAnnouncement(kind: string): boolean;
  persistentProtection(): boolean;
  allowsImmediateExecution(event: import('../plugin/hooks.js').PostVoteEvent): boolean;
  onTargetsChosen(targets: readonly PlayerRef[]): Promise<void>;
  allowsRoleChange(target: PlayerRef, nextRole: RoleId): boolean;
  allowsDuplicateRole(query: {readonly target: PlayerRef; readonly role: RoleId}): boolean;
  onExecution(event: ExecutionEvent): Promise<void>;
  playerChoiceCandidates(query: {readonly candidates: readonly PlayerRef[]; readonly count?: number}): readonly PlayerRef[];
  requiredPlayerSeats(query: PlayerChoiceQuery): readonly number[];
  validatePlayerChoice(targets: readonly PlayerRef[], query?: PlayerChoiceQuery): boolean;
  alignmentDecision(query: {readonly target: PlayerRef; readonly alignment: Alignment}): Promise<Alignment>;
  onAbilityAcquired(): Promise<void>;
  previewDeathQualification(query: DeathQualificationQuery): string | undefined;
  qualifiesDeath(query: DeathQualificationQuery): boolean;
  interceptDeathLink(event: DeathEvent): Promise<boolean>;
  winCondition(event: WinCheckEvent): Promise<GameVerdict | 'defer' | null>;
  roleChangeTarget(query: { readonly target: PlayerRef; readonly role: RoleId }): Promise<PlayerRef>;
  projectGrimoire(query: GrimoireProjectionQuery, phase?: 'request'): readonly import('../storyteller/decision-point.js').GrimoireSeat[] | undefined;
  characterCandidates(query: {readonly purpose:string;readonly candidates:readonly RoleId[]}): readonly RoleId[];
  forecastWakes(): readonly number[];
  informationCandidates(query: {kind:'demon-killer';killer:PlayerRef}): Promise<readonly number[]>;
  retention(target: PlayerRef): {persistAfterSourceDeath:boolean};
  allowsSuccession(query: {dying:PlayerRef;successor:PlayerRef;event?:DeathEvent}): boolean;
  allowsAlignmentChange(target: PlayerRef, next: Alignment): boolean;
  afterRoleChange(event: InteractionRoleChange): Promise<void>;
  malfunctions(): Promise<readonly MalfunctionEvidence[]>;
}
