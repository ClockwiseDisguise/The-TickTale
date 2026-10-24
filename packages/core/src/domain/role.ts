import type { Team } from './alignment.js';

export type RoleId = string;

export interface Role {
  readonly id: RoleId;
  readonly name: string;
  readonly team: Team;
}
