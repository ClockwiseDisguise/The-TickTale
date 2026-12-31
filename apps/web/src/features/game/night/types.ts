import type { GameInformation } from '@ticktale/core';

/** Supplied by the room service. The UI must never infer these from role truth. */
export interface InformationChoice {
  players: [string | null, string | null];
  roleId: string | null;
  eligiblePlayers: [string[], string[]];
  eligiblePairs: [string, string][];
  eligibleRoles: string[];
  ready: boolean;
  allowNone?: boolean;
  noneSelected?: boolean;
}

/** A delivered, recipient-only receipt survives action completion and daybreak. */
export interface NightInformation {
  id: string;
  /** Exact authorized journal event ID, independent of the receipt's epoch prefix. */
  eventId?: string;
  initialIdentity?: true;
  channel: 'ability' | 'setup';
  /** 随能力行动送达的身份变化带有行动标识；发牌时送达的身份没有。 */
  actionId?: string;
  messageType: GameInformation['type'];
  sourceRoleId: string;
  sourceLabel?: string;
  recognition?: { demonOnly?: boolean; demonId: string; demonIds?: string[]; audience?: 'demon' | 'minions'; marionetteIds?: string[]; minionIds: string[] };
  round: number;
  phaseLabel?: string;
  playerIds: string[];
  roleId?: string;
  roleIds?: string[];
  value?: number | boolean | 'clockwise' | 'counterclockwise' | 'equal' | 'good' | 'evil' | 'neither';
  grantDirection?: 'given' | 'received';
  alignment?: 'good' | 'evil';
  phaseKey?: `N${number}` | `D${number}`;
  empty?: boolean;
  text: string;
}
