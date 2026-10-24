import type { DeathOutcome } from '../death/death-outcome.js';
import type { DeathTag } from '../death/death-intent.js';
import type { Alignment, Team } from '../domain/alignment.js';
import type { Role, RoleId } from '../domain/role.js';
import type { NightControl } from '../night/night-control.js';
import type { PlayerRef } from '../perception/player-ref.js';
import type { QueryContext } from '../perception/query-context.js';
import type { RandomSource } from '../ports/random-source.js';
import type { StorytellerDecider } from '../storyteller/decision-point.js';
import type { PluginState } from './plugin-state.js';

/**
 * The only reference that carries the plugin's own true role. Deliberately
 * carries no malady status: self knowledge of drunk/poisoned comes from the
 * ability narrative and the §7 status wrapper's cognition overrides, never
 * from a privileged query channel — `query.status(ctx.self)` is the
 * registered view through the owner's own responder.
 */
export interface SelfPlayerRef extends PlayerRef {
  readonly role: RoleId;
  readonly team: Team;
  readonly alignment: Alignment;
}

/**
 * Information a plugin reveals to its player. Concrete payload shapes belong
 * to the declaring character; the core keeps the payload open so new roles do
 * not require engine changes.
 */
export interface LearnQuery {
  readonly type: string;
  readonly [key: string]: unknown;
}

export interface ChoosePlayerOptions {
  readonly prompt: string;
  readonly candidates: readonly PlayerRef[];
}

export interface ChoosePlayersOptions extends ChoosePlayerOptions {
  readonly count: number;
}

export interface ChooseRoleOptions {
  readonly prompt: string;
  readonly candidates: readonly Role[];
}

export interface ChooseContext {
  player(
    options: ChoosePlayerOptions & { readonly optional: true },
  ): Promise<PlayerRef | undefined>;
  player(options: ChoosePlayerOptions): Promise<PlayerRef>;
  players(
    options: ChoosePlayersOptions & { readonly optional: true },
  ): Promise<readonly PlayerRef[] | undefined>;
  players(options: ChoosePlayersOptions): Promise<readonly PlayerRef[]>;
  role(
    options: ChooseRoleOptions & { readonly optional: true },
  ): Promise<Role | undefined>;
  role(options: ChooseRoleOptions): Promise<Role>;
}

export interface KillOptions {
  /**
   * Extra death-pipeline tags; the host tags the acting ability itself.
   * For example, execution deaths are requested as `kill(target, { tags: ['execution'] })`.
   */
  readonly tags?: readonly DeathTag[];
}

export interface ProtectOptions {
  readonly until?: 'dawn' | 'dusk';
}

export interface PluginContext<TState extends PluginState = PluginState> {
  readonly self: SelfPlayerRef;
  /** Every player in seat order, dead players included. */
  readonly players: readonly PlayerRef[];
  readonly query: QueryContext;
  readonly storyteller: StorytellerDecider;
  readonly random: RandomSource;
  readonly state: TState;
  readonly choose: ChooseContext;
  /** Live control over tonight's schedule: insert extra actions, suppress pending ones. */
  readonly night: NightControl;

  learn(info: LearnQuery): Promise<void>;
  kill(target: PlayerRef, options?: KillOptions): Promise<DeathOutcome>;
  protect(target: PlayerRef, options?: ProtectOptions): Promise<void>;
}
