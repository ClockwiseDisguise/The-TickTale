import type { JournalEntry } from '@ticktale/core';
import type { JournalReader } from '../../summaryText';
import type { EventOf } from '../shared';

export interface ActionSummaryContext {
  readonly entries: JournalEntry[];
  readonly history: readonly JournalEntry[];
  readonly reader: JournalReader;
  readonly actionId: string | undefined;
  readonly start: EventOf<'action.started'> | undefined;
  readonly ownStart: EventOf<'action.started'> | undefined;
  readonly result: EventOf<'action.resolved'> | undefined;
  readonly actorSeat: number | undefined;
  readonly system: boolean;
  readonly administrative: boolean;
  readonly malady: string | undefined;
  readonly cause: string;
  readonly actorWho: string;
  readonly roleOverride: string | undefined;
  readonly choiceEvents: EventOf<'choice.made' | 'choice.passed'>[];
}

export type ActionRule = (context: ActionSummaryContext) => string | undefined;
