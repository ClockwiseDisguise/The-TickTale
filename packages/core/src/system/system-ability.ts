import type { PluginPlayer, PluginContext } from '../plugin/plugin-context.js';
import type { Role } from '../domain/role.js';
import type { Storyteller } from '../ports/storyteller.js';
import type { GameInformation } from '../journal/index.js';
import type { NightInsertOptions } from '../night/night-control.js';
import type { SystemRequest } from './recognition.js';

export interface InformationDelivery {
  readonly batchId: string;
  readonly recipientSeats: readonly number[];
}

/** System actions have no player ability, wake, impairment or borrowing semantics. */
export interface SystemContext {
  readonly allowsBluffs?: (seat: number) => boolean;
  readonly nightNumber: number;
  readonly players: readonly PluginPlayer[];
  readonly scriptRoles: readonly Role[];
  recognition(plan: import('./recognition.js').RecognitionPlan, onSuppressed?: (sourceRole: string) => void): import('./recognition.js').RecognitionPlan | undefined;
  readonly random: Pick<import('../ports/random-source.js').RandomSource,'shuffle'>;
  readonly storyteller: Storyteller;
  inform(recipientSeats: readonly number[], message: GameInformation): Promise<void>;
}

export interface SystemPlanView extends Pick<SystemContext, 'nightNumber' | 'players' | 'scriptRoles' | 'allowsBluffs'> {
  readonly recognizeSmallGames?: boolean;
  readonly requests: readonly SystemRequest[];
  /** 开夜排期后，每次刷新都带上当前行动值和自上次排期以来新增的请求。 */
  readonly refresh?: { readonly currentOrder: number; readonly newRequests: readonly SystemRequest[] };
  readonly contexts: readonly Pick<PluginContext, 'self' | 'players' | 'state' | 'ability'>[];
}

export interface SystemNightPlan extends NightInsertOptions {
  /** A queue display anchor, with no authority or lifecycle ownership. */
  readonly actorSeat: number;
  readonly key: string;
  readonly deliveryKey?: string;
  readonly run: (context: SystemContext) => Promise<void>;
}

export interface SystemAbility {
  readonly id: string;
  readonly plan: (view: SystemPlanView) => readonly SystemNightPlan[];
}
