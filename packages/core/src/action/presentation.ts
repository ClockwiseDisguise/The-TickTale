import type { JsonValue } from '../domain/json.js';
import type { GameInformation } from '../journal/index.js';
import { z } from 'zod';

/** Public meaning explicitly supplied for this chooser's operation, not hidden progress. */
export const choicePresentationSchema = z.strictObject({
  choiceOperation: z.enum(['exchange', 'kill', 'assign']).optional(),
  choiceIndex: z.number().int().min(1).max(20).optional(),
  choiceTotal: z.number().int().min(1).max(20).optional(),
  choiceContext: z.string().min(1).max(80).optional(),
});
export type ChoicePresentation = Readonly<z.infer<typeof choicePresentationSchema>>;

/** Allowlist only the fields shared by the prompt, seat receipt and review. */
export function choicePresentationFor(source: ChoicePresentation, concealSource = false): ChoicePresentation {
  return {
    ...(source.choiceOperation ? { choiceOperation: source.choiceOperation } : {}),
    ...(source.choiceIndex !== undefined ? { choiceIndex: source.choiceIndex } : {}),
    ...(source.choiceTotal !== undefined ? { choiceTotal: source.choiceTotal } : {}),
    ...(!concealSource && source.choiceContext ? { choiceContext: source.choiceContext } : {}),
  };
}

/** Truth-side causal identity. Player projections must allocate their own identity. */
export interface ActionPresentationRef {
  readonly actionId: string;
  readonly parentActionId?: string;
  readonly groupId: string;
  readonly stepIndex: number;
}

export type PhaseKey = `N${number}` | `D${number}`;
export interface PhaseCompletion {
  readonly phaseKey: PhaseKey;
  readonly publicationId: string;
  readonly completedAt: number;
}
export type CardFamily = 'target' | 'value' | 'review' | 'editor' | 'result';
export type CardStage = 'waitingPlayer' | 'editing' | 'submitting' | 'accepted' | 'awaitingRuling'
  | 'settled' | 'completed' | 'delivered' | 'skipped' | 'failed';
export const CARD_STATUS_KEYS = [
  'player.wait', 'player.idle', 'player.accepted', 'player.content.accepted', 'player.night.complete',
  'player.information.delivered', 'host.wait.player', 'host.wait.submit',
  'history.settled', 'history.skipped', 'history.failed', 'history.protected', 'history.noChange',
] as const;
export type CardStatusKey = typeof CARD_STATUS_KEYS[number];
export type CardContent =
  | { readonly type: 'selection'; readonly seats: readonly number[]; readonly roles: readonly string[]; readonly prompt?: string }
  | { readonly type: 'information'; readonly message: GameInformation }
  | { readonly type: 'statement'; readonly text: string }
  | { readonly type: 'status'; readonly key: CardStatusKey; readonly targets?: readonly number[]; readonly roles?: readonly string[] }
  | { readonly type: 'grimoireReceipt'; readonly displayedAt?: number; readonly opened?: boolean; readonly completed: boolean };
export interface StorytellerCardDetails {
  /** A choice made while dealing, before the first-night schedule exists. */
  readonly preparation?: true;
  /** Storyteller only. Sequential questions never share a parallel response window. */
  readonly parallelChoiceId?: string;
  readonly questionKind?: 'choose' | 'storyteller';
  readonly questionType?: string;
  readonly sourceSeat?: number;
  readonly recipientSeat?: number;
  readonly sourceRoleId?: string;
  readonly actualRoleId?: string;
  readonly reference?: JsonValue;
  readonly registration?: JsonValue;
  readonly actualResult?: JsonValue;
  readonly relatedEvents?: readonly JsonValue[];
  readonly specialHints?: readonly string[];
}
interface ActionCardBase extends ActionPresentationRef, ChoicePresentation {
  readonly grantedByOther?: true;
  readonly eventId?: string;
  readonly cardId: string;
  readonly phaseKey: PhaseKey;
  readonly family: CardFamily;
  readonly stage: CardStage;
  readonly actorSeat?: number;
  readonly displayRoleId?: string;
  /** Owner's identity at the time of the action, scoped to the card's viewer. */
  readonly ownerRoleId?: string;
  readonly revision: number;
  readonly canSubmit: boolean;
  readonly decisionId?: string;
  readonly content: CardContent;
}
export type ActionCard =
  | (ActionCardBase & { readonly viewer: 'player' })
  | (ActionCardBase & { readonly viewer: 'storyteller'; readonly storytellerDetails: StorytellerCardDetails });
