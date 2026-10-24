import type { PluginContext } from '../plugin/plugin-context.js';
import type { PluginState } from '../plugin/plugin-state.js';

/**
 * The context a night action runs with: the acting plugin's own
 * `PluginContext` plus tonight's ambient, which the host derives from the
 * authoritative state when it builds the action's schedule entry.
 *
 * The host builds one `NightContext` per scheduled entry (`ScheduledAction.run`),
 * scoped to the entry's owner and role — a player whose role changed mid-night
 * acts again in a context built for the new role, with the new role's plugin
 * state. Actions added via `NightControl.insert` run with the inserting
 * plugin's own `NightContext`, never another player's: `ctx.self` would leak
 * that player's true role.
 *
 * The status layer (Architecture.md §7) wraps this context for drunk or
 * poisoned owners before the action sees it — `learn` returns plausible lies
 * and `kill` / `protect` silently fail — so actions run unmodified and stay
 * oblivious to the distortion.
 */
export interface NightContext<TState extends PluginState = PluginState>
  extends PluginContext<TState> {
  /**
   * 1-based ordinal of the night in progress: the first night is 1, the next
   * night is 2, and so on. The host derives it from the authoritative clock
   * (`dayNumber` counts from 0 during nights). First-night checks read
   * `nightNumber === 1` — the same bit the host uses to dispatch a role's
   * `onFirstNight` vs `onNight` hook and to pick the `firstNightOrder`
   * column; actions inserted via `NightControl.insert` have no such split
   * and read this field instead. Ability texts like "every third night"
   * resolve directly against this value.
   */
  readonly nightNumber: number;
}
