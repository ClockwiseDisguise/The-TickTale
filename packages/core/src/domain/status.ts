import type { Alignment } from './alignment.js';
import type { Player } from './player.js';

/**
 * The malady labels an ability text can talk about. Drunk and poisoned are
 * one mechanic — an ability fails and its information is replaced (Architecture.md
 * §7) — and the label is not stored anywhere: it follows the applier's
 * alignment, so "drunk" and "poisoned" differ only in who applied them
 * (good appliers leave the player drunk, evil ones poisoned).
 */
export type Malady = 'drunk' | 'poisoned';

/**
 * The moment a malady layer stops holding: at the next dawn, at the next dusk,
 * or never (lasts until the host removes it or the game ends). Which dawn or
 * dusk is the next one after application is the host's phase-machine concern;
 * layers carry no timestamp, so an ability that re-applies each night models
 * multi-night maladies itself.
 */
export type StatusExpiry = 'dawn' | 'dusk' | 'never';

/**
 * One application of drunk/poison to one player. Several characters may
 * afflict the same seat, so layers stack: the player has the malady while at
 * least one layer of its alignment is present, and the malady only ends when
 * the count reaches zero.
 */
export interface MaladyLayer {
  /**
   * Seat of the applying player, or null when the storyteller applies the
   * malady on a character's behalf (the Drunk's setup, the Sweetheart's death).
   */
  readonly applierSeat: number | null;

  /**
   * The applier's alignment at application time — the drunk/poison
   * distinction itself. Snapshot on purpose: the Snake Charmer can swap
   * alignments afterwards, and a malady keeps the label of the player who
   * cast it, not of who they are now.
   */
  readonly applierAlignment: Alignment;

  /** When this layer stops holding. */
  readonly expires: StatusExpiry;
}

/**
 * Authoritative per-seat malady record, held on `Player.status`. Only the
 * layers are stored; whether the player is drunk/poisoned is derived through
 * `hasMalady` / `statusOf`. The stack count is floored at zero: layers are
 * only ever appended or filtered out, so no removal path can drive a stack
 * negative — removing or clearing from an empty stack is a no-op. Protection
 * is not part of this record — it is an input to the death pipeline
 * (Architecture.md §6/§7), not a layer here.
 */
export interface StatusState {
  /** Mutable in place behind the room's serial command queue. */
  layers: MaladyLayer[];
}

/**
 * The condition a status query answers about one player: alive plus the two
 * malady labels. This is the view `ctx.query.status` resolves to and the truth
 * a status responder receives — the registered answer may still differ from it.
 */
export interface PlayerStatus {
  readonly alive: boolean;
  readonly drunk: boolean;
  readonly poisoned: boolean;
}

/** Drunk is the good applier's malady, poison the evil one's. */
export function maladyFor(applierAlignment: Alignment): Malady {
  return applierAlignment === 'good' ? 'drunk' : 'poisoned';
}

/** The inverse of `maladyFor`: which alignment's layers a malady label reads. */
export function maladyAlignment(malady: Malady): Alignment {
  return malady === 'drunk' ? 'good' : 'evil';
}

/**
 * Whether the player currently has the malady: at least one layer of the
 * malady's alignment is present. Multiple layers from multiple appliers make
 * no difference — the malady ends only when the last layer is gone.
 */
export function hasMalady(player: Player, malady: Malady): boolean {
  const alignment = maladyAlignment(malady);
  return player.status.layers.some((layer) => layer.applierAlignment === alignment);
}

/** The authoritative condition of a seat, before any registration rules. */
export function statusOf(player: Player): PlayerStatus {
  return {
    alive: player.alive,
    drunk: hasMalady(player, 'drunk'),
    poisoned: hasMalady(player, 'poisoned'),
  };
}

/** One malady application as submitted to `applyMalady`. */
export interface MaladyApplication {
  /** Seat of the applying player, or null for a storyteller application. */
  readonly applierSeat: number | null;
  /**
   * The applier's alignment at application time; the malady label is derived
   * from it and never passed separately, so a good applier cannot leave a
   * "poison" layer or vice versa.
   */
  readonly applierAlignment: Alignment;
  /** When the new layer stops holding. */
  readonly expires: StatusExpiry;
}

/**
 * Applies one malady layer to the player. Layers stack across appliers: the
 * malady holds while any layer does and only ends when the count reaches
 * zero, so callers remove their own layer instead of clearing the status.
 */
export function applyMalady(
  player: Player,
  application: MaladyApplication,
): MaladyLayer {
  const layer: MaladyLayer = {
    applierSeat: application.applierSeat,
    applierAlignment: application.applierAlignment,
    expires: application.expires,
  };
  player.status.layers.push(layer);
  return layer;
}

/**
 * Removes every layer the given seat applied (null = storyteller-applied) and
 * returns how many. Only the applier's own layers end — other characters'
 * layers keep the malady in place.
 */
export function removeMaladiesByApplier(
  player: Player,
  applierSeat: number | null,
): number {
  const before = player.status.layers.length;
  player.status.layers = player.status.layers.filter(
    (layer) => layer.applierSeat !== applierSeat,
  );
  return before - player.status.layers.length;
}

/**
 * Removes the layers that stop holding at this phase transition ('dawn' or
 * 'dusk') and returns how many; 'never' layers survive every transition. The
 * host calls this from its phase machine — one call per dawn and per dusk.
 */
export function expireMaladies(player: Player, at: 'dawn' | 'dusk'): number {
  const before = player.status.layers.length;
  player.status.layers = player.status.layers.filter(
    (layer) => layer.expires !== at,
  );
  return before - player.status.layers.length;
}

/**
 * Directly clears malady stacks, bypassing per-applier bookkeeping — the
 * purification-style path. With a malady label, every layer of that label
 * ends (all appliers, any expiry); without one, the whole record does.
 * Returns how many layers were removed. Like every removal it is floored at
 * zero layers: clearing an empty stack removes nothing.
 */
export function clearMaladies(player: Player, malady?: Malady): number {
  const before = player.status.layers.length;
  if (malady === undefined) {
    player.status.layers = [];
  } else {
    const alignment = maladyAlignment(malady);
    player.status.layers = player.status.layers.filter(
      (layer) => layer.applierAlignment !== alignment,
    );
  }
  return before - player.status.layers.length;
}
