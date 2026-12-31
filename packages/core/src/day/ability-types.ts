import type { JournalEntry } from '../journal/index.js';
import type { PublicClaim, NominationEvent } from '../plugin/hooks.js';
import type { PluginContext } from '../plugin/plugin-context.js';
import type { JsonValue } from '../domain/json.js';
import type { RegistrationRead, RegistrationPlanChoice } from '../registration/registration-context.js';

/** A pure description of the identity reads made by this declaration's real ability. */
export interface DeclarationRegistrationReview {
  readonly reads: readonly RegistrationRead[];
  readonly actionKey?: string;
  /** The single private-memory transaction permitted before these reads. */
  readonly spend?: { readonly ability: string; readonly remaining: number };
}
export interface DeclarationRegistrationAnswer {
  readonly planId: string;
  readonly revision: number;
  readonly authorityRevision: string;
  readonly choices: readonly RegistrationPlanChoice[];
}

export type DayAbilityStage = 'chat' | 'nominations' | 'accepting' | 'debate' | 'vote' | 'execution' | 'complete';
export interface DayPrivateVisitRequest {
  readonly type: string;
  readonly question?: string;
}
export interface KnownDayAbility {
  readonly role: string;
  /** A privately delivered guess prompt, never a grant of the guessed role. */
  readonly guessRole?: string;
  readonly epoch: string;
  readonly remaining: number;
  readonly firstDay?: number;
  readonly usedToday?: boolean;
  readonly publiclyDead?: boolean;
}
export interface KnownDayAbilityProjection {
  readonly abilities: readonly KnownDayAbility[];
  /** Compatibility summary for existing owner snapshots. */
  readonly remaining?: number;
  /** Limits on the owner's known action, separate from public performance quotas. */
  readonly declarationRemaining?: Readonly<Record<string, number>>;
  readonly vote?: {readonly master: number | null; readonly unlocked: boolean};
}
export interface DayAbilityKnowledgeInput {
  /** Public script only. Never use the actual dealt roles to infer a player's abilities. */
  readonly scriptRoles?: readonly { readonly id: string; readonly team?: string }[];
  /** Frozen only once a ballot opens. */
  readonly voteVisibility?: import('./policy.js').VoteVisibility;
  readonly seat: number;
  readonly role?: string;
  readonly day: number;
  readonly entries: readonly JournalEntry[];
  readonly publiclyAlive?: boolean;
  readonly raisedSeats?: readonly number[];
  readonly origin?: JournalEntry;
  /** Authorized delivered identity boundary, using the same sequence coordinates as entries. */
  readonly identityOrigin?: Readonly<Pick<JournalEntry, 'id' | 'seq' | 'day' | 'phase'>>;
}
export interface DayAbilityKnowledgeContext extends DayAbilityKnowledgeInput {
  readonly role: string;
  /** Delegation receives only the same authorized visible data. */
  project(input: Pick<DayAbilityKnowledgeInput, 'role' | 'entries' | 'origin'>): KnownDayAbilityProjection;
}
export interface DayAbilityActualStatus {
  readonly eligible: boolean;
  readonly remaining: number;
  readonly prepareReviewEffect?: () => string | undefined | Promise<string | undefined>;
}
export interface DayDeclarationPresentation {
  readonly ability: string;
  readonly target: number;
  readonly intentId: string;
}
export interface DayDeclarationDefinition {
  readonly id: string;
  /** Admission uses only the public accepted nomination, never the actor's actual ability. */
  readonly nomination?: 'nominee';
  readonly matches: (claim: PublicClaim) => boolean;
  readonly allowDead?: boolean;
  readonly stages?: readonly DayAbilityStage[];
  readonly interrupts?: readonly ('debate' | 'vote')[];
  readonly quota?: {readonly key: string; readonly limit: number; readonly units?: (claim: PublicClaim) => number; readonly scope?: 'execution'};
  readonly validate?: (claim: PublicClaim, seatExists: (seat: number, condition?: 'living') => boolean, scriptRoles?: readonly string[]) => void;
  readonly confirm?: (ctx: PluginContext, claim: PublicClaim, status: DayAbilityActualStatus | undefined) => Promise<void>;
  /** Public procedure runs for every lawful declaration, including a bluff and an approved request. */
  readonly perform?: (ctx: PluginContext, claim: PublicClaim) => Promise<void>;
  readonly statementRuling?: boolean;
  /** Read-only preview prepared once for this declaration, visible only to the storyteller. */
  readonly reviewEffect?: (ctx: PluginContext, claim: PublicClaim) => string | undefined | Promise<string | undefined>;
  readonly registrationReview?: (ctx: PluginContext, claim: PublicClaim, status: DayAbilityActualStatus | undefined) => DeclarationRegistrationReview | undefined;
  readonly presentation?: (claim: PublicClaim) => DayDeclarationPresentation | undefined;
  readonly resultText?: (claim: PublicClaim, died: boolean) => string;
  readonly logResolution?: boolean;
}
export interface DayPrivateVisitDefinition {
  /** A public script can offer a private request without revealing whether the host role was dealt. */
  readonly scriptRequest?: {readonly role:string; readonly actors:readonly string[]};
  /** Private, shared guess about this role, available only after receiving its in-play notice. */
  readonly invitedBy?: { readonly role: string; readonly team: import('../domain/alignment.js').Team;
    readonly accepts?: (message: import('../journal/index.js').GameInformation) => boolean };
  readonly id: string;
  readonly matches: (request: DayPrivateVisitRequest) => boolean;
  readonly allowDead?: boolean;
  readonly stages?: readonly DayAbilityStage[];
  readonly validate?: (request: DayPrivateVisitRequest) => void;
}
export interface CharacterDayAbilities {
  /** Some public roles use a finite token balance even while alive. */
  readonly startingVotes?: number;
  /** This role can assign nominations to the storyteller at the table. */
  readonly storytellerNominations?: (ctx: PluginContext) => boolean;
  readonly canCloseNominations?: (ctx: PluginContext) => boolean;
  readonly voteThreshold?: (ctx: PluginContext) => number | undefined;
  /** 在公开剧本中即开放提名说书人。只有处决落定时才传入真实角色。 */
  readonly storytellerExecution?: (players: readonly { readonly role: string }[]) => import('../plugin/hooks.js').GameVerdict;
  readonly publicPolicy?: (view: Pick<DayAbilityKnowledgeInput, 'seat' | 'day' | 'entries'> & {readonly scriptRoles: readonly string[]}) => import('./policy.js').DayPolicy | undefined;
  readonly declarations?: readonly DayDeclarationDefinition[];
  readonly visits?: readonly DayPrivateVisitDefinition[];
  readonly project?: (view: DayAbilityKnowledgeContext) => KnownDayAbilityProjection;
  readonly actual?: (ctx: PluginContext, actionId: string) => DayAbilityActualStatus | undefined;
  readonly nominationReference?: (ctx: PluginContext, event: NominationEvent) => JsonValue;
  readonly preview?: (ctx: PluginContext) => readonly string[];
}
