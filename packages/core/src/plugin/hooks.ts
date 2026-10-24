import type { DeathIntent, DeathTag } from '../death/death-intent.js';
import type { RoleId } from '../domain/role.js';
import type { PlayerStatus } from '../domain/status.js';
import type { NightContext } from '../night/night-context.js';
import type { PlayerRef } from '../perception/player-ref.js';
import type { PluginContext } from './plugin-context.js';
import type { PluginState } from './plugin-state.js';

export interface NominationEvent {
  readonly nominator: PlayerRef;
  readonly nominee: PlayerRef;
}

export interface ExecutionEvent {
  readonly player: PlayerRef;
}

export type PublicClaim =
  | { readonly type: 'statement'; readonly text: string }
  | {
      readonly type: 'roleGuess';
      readonly target: PlayerRef;
      readonly role: RoleId;
    }
  | { readonly type: 'slayerShot'; readonly target: PlayerRef } // 宣称自己是猎手，然后开枪
  | { readonly type: 'goblinReveal' } // 宣称自己是哥布林
  | { readonly type: 'custom'; readonly tag: string; readonly text?: string };

export interface PublicClaimEvent {
  readonly player: PlayerRef;
  readonly claim: PublicClaim;
}

/** Plugin-visible death notification; the ability source stays opaque. */
export interface DeathEvent {
  readonly player: PlayerRef;
  readonly tags: readonly DeathTag[];
}

/**
 * A status query routed to the asked player's character plugin. The host
 * computes the authoritative condition itself and hands it to the responder:
 * first-party plugin code is trusted with the truth (Architecture.md §8), and
 * its return value — not the truth — is what the asking ability sees.
 */
export interface StatusQueryEvent {
  /**
   * Seat that asked, or null when the host queries on its own behalf (setup,
   * projections). Kept opaque on purpose: the responder may treat askers
   * differently, but it cannot read the asker's role through it.
   */
  readonly askerSeat: number | null;

  /** The authoritative condition of the asked player, straight from the state. */
  readonly truth: PlayerStatus;
}

/**
 * Answers status queries about the owner — from other abilities and from the
 * owner's own (`query.status(ctx.self)` takes this same path; the truth
 * channel `query.trueStatus` does not). Runs with the asked player's own
 * context (`ctx.self` is the owner, state scoped to the owner and role),
 * built by the engine like a night context. Declaring it is optional: without
 * it the truth passes through unchanged. The return value replaces the answer
 * wholesale — a Zombuul-like registration answers `{ ...truth, alive: true }`
 * while dead, not a partial patch.
 */
export type StatusQueryResponder<TState extends PluginState = PluginState> = (
  ctx: PluginContext<TState>,
  event: StatusQueryEvent,
) => PlayerStatus | Promise<PlayerStatus>;

export type NightAction<TState extends PluginState = PluginState> = (
  ctx: NightContext<TState>,
) => Promise<void>;

export type DayListener<
  TEvent,
  TState extends PluginState = PluginState,
> = (ctx: PluginContext<TState>, event: TEvent) => Promise<void>;

/** Runs when the plugin owner dies. */
export type DeathTrigger<TState extends PluginState = PluginState> = (
  ctx: PluginContext<TState>,
  event: DeathEvent,
) => Promise<void>;

/** Runs when another player dies. */
export type DeathListener<TState extends PluginState = PluginState> = (
  ctx: PluginContext<TState>,
  event: DeathEvent,
) => Promise<void>;

export interface PassiveModifier<TState extends PluginState = PluginState> {
  /** Returning true prevents this intent from killing the target. */
  deathImmunity?(
    ctx: PluginContext<TState>,
    intent: DeathIntent,
  ): boolean | Promise<boolean>;
}

export interface CharacterHooks<TState extends PluginState = PluginState> {
  readonly onFirstNight?: NightAction<TState>;
  readonly onNight?: NightAction<TState>;
  readonly onDeath?: DeathTrigger<TState>;
  readonly onOtherDeath?: DeathListener<TState>;
  readonly onNomination?: DayListener<NominationEvent, TState>;
  readonly onExecution?: DayListener<ExecutionEvent, TState>;
  readonly onPublicClaim?: DayListener<PublicClaimEvent, TState>;
  /**
   * Responds to other abilities' status queries about the owner; absent means
   * the truth passes through. This is the status counterpart of the
   * registration layer (Architecture.md §8): what others read is what this
   * plugin answers, not the stored truth.
   */
  readonly onStatusQuery?: StatusQueryResponder<TState>;
  readonly passive?: PassiveModifier<TState>;
}
