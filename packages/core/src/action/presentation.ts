import type { JsonValue } from '../domain/json.js';
import type { GameInformation } from '../journal/index.js';

/** Public meaning explicitly supplied for this chooser's operation, not hidden progress. */
export interface ChoicePresentation {
  readonly choiceOperation?: 'exchange' | 'kill';
  readonly choiceIndex?: number;
  readonly choiceTotal?: number;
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
  | { readonly type: 'grimoireReceipt'; readonly displayedAt?: number; readonly completed: boolean };
export interface StorytellerCardDetails {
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
