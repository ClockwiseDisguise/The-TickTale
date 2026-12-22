import type { DecisionDto, GameActionDto, SnapshotDto } from '@ticktale/protocol';
import type { Request } from '../../../../shared/network';
import type { Command, CommandType, RoomSnapshot } from '../../model';
import type { createPreparationDraft } from '../../preparation/draft';
import type { DecisionDrafts } from '../decisionDrafts';
import type { createJournalSync } from '../journalSync';

type PreparationDraftEditor = ReturnType<typeof createPreparationDraft>;

/** Adapter capabilities exposed to command handlers. State is read through getters
 * so handlers always observe the latest adapter state. */
export interface CommandContext {
  latest(): SnapshotDto | undefined;
  snapshot(): RoomSnapshot;
  preparation(): PreparationDraftEditor | undefined;
  host(): boolean;
  roomHost(): boolean;
  aiHost(): boolean;
  requireConnected(): void;
  requireStoryteller(): void;
  requirePublicSetup(): void;
  requireSetup(): void;
  current(command: { actionId?: string }): DecisionDto;
  send(request: Request, decisionId?: string): Promise<void>;
  gameCommand(command: GameActionDto): Promise<void>;
  publish(): void;
  publishPreparation(): void;
  uiRole(id: string | undefined): string;
  backendRole(id: string): string;
  drafts: DecisionDrafts;
  journal: ReturnType<typeof createJournalSync>;
  roomId: string;
  profileId: string;
  selfSeat(): number | undefined;
  now(): number;
}

/** A command handler narrowed to a single command type. */
export type CommandHandler<K extends CommandType> = (command: Extract<Command, { type: K }>) => void | Promise<void>;

/** Every command type must be handled exactly once. */
export type CommandHandlers = { [K in CommandType]: CommandHandler<K> };
