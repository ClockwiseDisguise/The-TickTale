import type { Alignment, Team } from '../domain/alignment.js';
import type { GameInformation, JournalEntry } from '../journal/index.js';
import type { GrimoireSeat } from './decision-point.js';

/** Validated information that has not yet reached its recipient's release window. Not a journal receipt. */
export interface PendingStorytellerInformation {
  readonly recipientSeat: number;
  readonly day: number;
  readonly phase: 'night' | 'day';
  readonly actionId?: string;
  readonly delivery: 'pending';
  readonly actualMessage: GameInformation;
}

/** Server-only read projection for storyteller decisions, never a player DTO. */
export interface StorytellerContextSnapshot {
  readonly script?: { readonly id?: string; readonly name?: string; readonly minPlayers?: number; readonly maxPlayers?: number };
  readonly knownIdentities?: readonly { readonly seat: number; readonly role: string; readonly alignment: Alignment }[];
  readonly publicStatements?: readonly { readonly seq: number; readonly journalSeq: number; readonly day: number;
    readonly phase: 'night' | 'day'; readonly seat: number | null; readonly speaker: 'player' | 'storyteller' | 'spectator'; readonly body: string }[];
  readonly gameId: string;
  readonly phase: 'night' | 'day';
  readonly day: number;
  /** alive is actual life, even when a living Zombuul registers as dead. */
  readonly players: readonly (GrimoireSeat & { readonly publicAlive: boolean })[];
  /** Remaining finite vote tokens, including those held by a registered-dead living seat. */
  readonly deadVotesRemaining?: number;
  readonly scriptRoles: readonly { readonly id: string; readonly name?: string; readonly team?: Team }[];
  readonly journal: readonly JournalEntry[];
  readonly releasedJournalSeqs: readonly number[];
  readonly pendingInformation?: readonly PendingStorytellerInformation[];
  readonly pendingNomination?: { readonly nominator: number; readonly nominee: number };
  readonly pendingExecution?: number | null;
}
