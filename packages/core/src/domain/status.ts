import type { Player } from './player.js';
import { isAliveForRules } from './player.js';
import type { RoleId } from './role.js';
import type { StatusEffect } from '../status/status-effects.js';
export type Malady = 'drunk' | 'poisoned';
export interface StatusState {
  effects: StatusEffect[];
  /** Persisted role incarnation; old contexts retain their source identity. */
  ability?: { role: RoleId; incarnation: number };
}
export interface PlayerStatus { readonly alive: boolean; readonly drunk: boolean; readonly poisoned: boolean; }
export function hasMalady(player: Player, malady: Malady): boolean {
  return player.status.effects.some(effect => !effect.abilityScope && effect.kind === malady && effect.state === 'active');
}
export function hasAnyMalady(player: Player): boolean { return hasMalady(player, 'drunk') || hasMalady(player, 'poisoned'); }
export function statusOf(player: Player): PlayerStatus {
  return { alive: isAliveForRules(player), drunk: hasMalady(player, 'drunk'), poisoned: hasMalady(player, 'poisoned') };
}
