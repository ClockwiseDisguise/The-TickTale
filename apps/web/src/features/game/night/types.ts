/** Supplied by the room service. The UI must never infer these from role truth. */
export interface InformationChoice {
  players: [string | null, string | null];
  roleId: string | null;
  eligiblePlayers: [string[], string[]];
  eligibleRoles: string[];
  ready: boolean;
  allowNone?: boolean;
  noneSelected?: boolean;
}

/** Only the service decides which of the visible options are enabled. */
export interface AnswerChoice {
  kind: 'number' | 'boolean' | 'role' | 'player';
  options: { id: string; label: string; enabled: boolean }[];
  selectedId: string | null;
  ready: boolean;
}

/** A delivered, recipient-only receipt survives action completion and daybreak. */
export interface NightInformation {
  id: string;
  sourceRoleId: string;
  sourceLabel?: string;
  round: number;
  playerIds: string[];
  roleId?: string;
  roleIds?: string[];
  value?: number | boolean;
  empty?: boolean;
  text: string;
}
