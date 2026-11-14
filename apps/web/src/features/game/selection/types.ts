export interface Selection {
  decisionId?: string;
  roleField?: 'role' | 'perceivedRole';
  presetSeat?: number;
  kind: 'players' | 'roles';
  eligible: string[];
  count: number;
  selected: string[];
  title: string;
  complete(ids: string[]): void;
}

export type BeginSelection = (request: Omit<Selection, 'selected'>) => void;
