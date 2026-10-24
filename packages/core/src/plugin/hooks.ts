import type { DeathIntent, DeathTag } from '../death/death-intent.js';
import type { RoleId } from '../domain/role.js';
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
  readonly passive?: PassiveModifier<TState>;
}
