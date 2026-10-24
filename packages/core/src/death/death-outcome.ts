import type { RoleId } from '../domain/role.js';
import type { PlayerRef } from '../perception/player-ref.js';
import type { DeathIntent } from './death-intent.js';

export interface PreventedDeath {
  readonly player: PlayerRef;
  readonly plugin: RoleId;
}

export interface DeathOutcome {
  readonly actuallyDied: readonly PlayerRef[];
  readonly preventedBy: readonly PreventedDeath[];
  readonly chainTriggered: readonly DeathIntent[];
}
