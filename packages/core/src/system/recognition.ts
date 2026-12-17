import type { PluginContext } from '../plugin/plugin-context.js';

export interface RecognitionPlan {
  readonly audience: 'minions' | 'demon';
  readonly recipientSeats: readonly number[];
  readonly demons: readonly number[];
  readonly minions: readonly number[];
  /** Candidate seats may be shown without disclosing which roles they hold. */
  readonly concealMinionRoles?: boolean;
  readonly nightNumber: number;
}
export interface CharacterRecognition {
  readonly bluffs?: false;
  /** A public script with this role must not expose a fixed, truthful evil-chat roster. */
  readonly concealsTeam?: true;
  /** Undefined suppresses the delivery. The host retains the original recipients. */
  readonly project: (context: PluginContext, plan: RecognitionPlan) => RecognitionPlan | undefined;
}
export interface SystemRequest {
  readonly sourceRole?: string;
  readonly id: string;
  readonly systemId: string;
  readonly key: string;
  readonly night: number;
}
