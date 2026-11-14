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
  channel: 'ability' | 'setup';
  messageType: GameInformation['type'];
  sourceRoleId: string;
  sourceLabel?: string;
  recognition?: { demonId: string; minionIds: string[] };
  round: number;
  phaseLabel?: string;
  playerIds: string[];
  roleId?: string;
  roleIds?: string[];
  value?: number | boolean;
  empty?: boolean;
  text: string;
}
