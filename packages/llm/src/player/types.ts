import type { AbortSignalLike } from '../client/chat-completion.js';

export const playerRoleMechanics = ['first-night-pair-townsfolk', 'first-night-pair-outsider', 'first-night-pair-minion',
  'first-night-count', 'first-night-single-role', 'living-neighbor-count', 'two-player-demon', 'executed-role',
  'night-death-role', 'execution-loss'] as const;
export type PlayerRoleMechanic = typeof playerRoleMechanics[number];

export interface PlayerRoleAdviceQuery { readonly roleId: string; readonly kind: 'play' | 'bluff' }
export interface PlayerRulePacket {
  readonly id: string;
  readonly version: string;
  readonly sourceRevision: number;
  readonly text: string;
}
export interface PlayerRoleAdvice extends PlayerRoleAdviceQuery {
  readonly paragraphs: readonly string[];
  /** Each reviewed paragraph carries its own conditions and must fit intact. */
  readonly format?: 'assertion-packages';
  readonly source?: { readonly url: string; readonly revisionId: number };
}
export type PlayerRoleAdviceLoader = (queries: readonly PlayerRoleAdviceQuery[], call: { signal: AbortSignalLike; deadlineAt: number }) =>
  Promise<readonly PlayerRoleAdvice[]>;

export type PlayerPhase = 'setup' | 'night' | 'day';
export interface PlayerFact {
  readonly id: string;
  readonly day: number;
  readonly phase: PlayerPhase;
  readonly text: string;
  /** Only for a delivered formal player declaration. */
  readonly claimantSeat?: number;
  /** Delivered body, before journal rendering. Used to attribute a statement, omitted from the prompt. */
  readonly statementBody?: string;
  /** Number of distinct seat-visible chat rows already delivered at receipt of this journal statement. */
  readonly observedChatCount?: number;
  readonly speakerId?: string;
  readonly interpretation?: 'unverified-player-claim';
}
export interface PlayerObservation extends PlayerFact {
  readonly playerId: string;
  /** Only the seated recipient's structured demonBluffs reading. */
  readonly bluffRoleIds?: readonly string[];
}
export interface PlayerChatMessage {
  readonly gameId: string;
  readonly seq: number;
  readonly day: number;
  readonly phase: PlayerPhase;
  readonly senderId: string;
  /** Omit for public chat. Private chat must include the current player. */
  readonly recipientId?: string;
  readonly body: string;
}

export interface EvidenceItem {
  readonly id: string;
  readonly kind: 'reading' | 'public-event' | 'claim' | 'action';
  /** Original source IDs. An unresolved attributed quotation has no verified original. */
  readonly sourceIds: readonly string[];
  readonly text: string;
  readonly speakerId?: string;
  readonly interpretation?: 'unverified-player-claim';
}
export interface SeatViewpoint {
  readonly evidence: readonly EvidenceItem[];
  readonly position?: string;
  readonly claimedRoleId?: string;
}

export const disclosureKinds = ['roleClaim', 'readingClaim', 'retraction', 'inference', 'commitment'] as const;
export type PlayerDisclosureKind = typeof disclosureKinds[number];
export type PlayerReconsiderOn = 'nominated' | 'newEvidence';
export interface PlayerStrategy {
  readonly considerRoleId?: string | null;
  readonly reconsiderOn?: PlayerReconsiderOn;
  readonly preferences?: { readonly shareEarly?: number; readonly verifyFirst?: number };
}
export interface PlayerSpeechMemo {
  readonly considerRoleId?: string | null;
  readonly reconsiderOn?: PlayerReconsiderOn;
  readonly marks?: readonly { readonly bubble: number; readonly kind: PlayerDisclosureKind }[];
}
export interface PlayerDisclosure {
  readonly sourceId: string;
  readonly kind: PlayerDisclosureKind;
}

/** The host supplies already-authorized observations, including perceived identity. */
export interface PlayerContext {
  readonly gameId: string;
  readonly playerId: string;
  readonly seat: number;
  readonly day: number;
  readonly phase: PlayerPhase;
  readonly stage?: string;
  readonly self: { readonly role: string | null; readonly alignment: 'good' | 'evil' | null };
  readonly players: readonly { readonly id: string; readonly seat: number; readonly name: string; readonly alive: boolean }[];
  readonly scriptRoles?: readonly { readonly id: string; readonly name: string; readonly ability: string; readonly mechanics?: PlayerRoleMechanic; readonly missingPublicAbility?: boolean }[];
  readonly publicFacts?: readonly PlayerFact[];
  readonly information?: readonly PlayerObservation[];
  /** Only committed actions, never unsent drafts. */
  readonly actions?: readonly PlayerObservation[];
  readonly chat?: readonly PlayerChatMessage[];
  /** Derived from delivered history. The provider independently reconstructs it from authorized rows. */
  readonly viewpoint?: SeatViewpoint;
  /** Pinned by the host for this game. Absent retains the old strict speech response. */
  readonly speechContractVersion?: 1 | 2;
  readonly speechStyle?: string;
  readonly strategy?: PlayerStrategy;
  /** Hints tied to delivered own speech. Text and audience are reconstructed from the source. */
  readonly disclosedToAudience?: readonly PlayerDisclosure[];
}

interface OpportunityBase { readonly id: string; readonly reason: string }
export type PlayerSpeechOpportunity = OpportunityBase & (
  | { readonly kind: 'public'; readonly sourceSeq?: number }
  | { readonly kind: 'reply'; readonly peerId: string }
  | { readonly kind: 'direct'; readonly peerIds: readonly string[] }
);
export type PlayerSpeechIntent =
  | { readonly kind: 'silent' }
  | { readonly kind: 'public'; readonly body: string; readonly followUps?: readonly string[] }
  | { readonly kind: 'direct'; readonly peerId: string; readonly body: string; readonly followUps?: readonly string[] };

interface QuestionBase { readonly id: string; readonly prompt: string }
interface OptionalChoice { readonly allowSkip?: boolean }
export type PlayerQuestion = QuestionBase & (
  | (OptionalChoice & { readonly kind: 'choosePlayers'; readonly candidates: readonly number[]; readonly min: number; readonly max: number })
  | (OptionalChoice & { readonly kind: 'chooseRole'; readonly candidates: readonly string[] })
  | (OptionalChoice & { readonly kind: 'chooseAlignment'; readonly candidates: readonly ('good' | 'evil')[] })
  | { readonly kind: 'nominate'; readonly candidates: readonly number[] }
  | { readonly kind: 'vote'; readonly nominator: number; readonly nominee: number; readonly canRaise: boolean;
      readonly isDead: boolean; readonly deadVoteAvailable: boolean; readonly focusEvidenceIds?: readonly string[] }
  | (OptionalChoice & { readonly kind: 'ability'; readonly options: readonly { readonly id: string; readonly description: string }[] })
  | { readonly kind: 'confirm' }
);
export type PlayerDecisionIntent =
  | { readonly kind: 'choosePlayers'; readonly seats: readonly number[] }
  | { readonly kind: 'chooseRole'; readonly roleId: string }
  | { readonly kind: 'chooseAlignment'; readonly alignment: 'good' | 'evil' }
  | { readonly kind: 'nominate'; readonly targetSeat: number }
  | { readonly kind: 'vote'; readonly raised: boolean; readonly useDeadVote: boolean }
  | { readonly kind: 'ability'; readonly optionId: string }
  | { readonly kind: 'confirm' }
  | { readonly kind: 'skip' };

export type PlayerTask = PlayerQuestion | PlayerSpeechOpportunity;

export interface PlayerResult<T> {
  readonly gameId: string;
  readonly playerId: string;
  readonly requestId: string;
  readonly intent: T;
  readonly memo?: PlayerSpeechMemo;
}
export interface PlayerCallOptions {
  readonly signal?: AbortSignalLike;
  /** Absolute milliseconds in the same clock as the provider's now(). */
  readonly deadlineAt?: number;
}
export interface LlmPlayer {
  speak(context: PlayerContext, opportunity: PlayerSpeechOpportunity, options?: PlayerCallOptions): Promise<PlayerResult<PlayerSpeechIntent>>;
  decide(context: PlayerContext, question: PlayerQuestion, options?: PlayerCallOptions): Promise<PlayerResult<PlayerDecisionIntent>>;
}
