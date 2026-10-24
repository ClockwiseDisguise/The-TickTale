declare const brand: unique symbol;

export type Brand<TValue, TName extends string> = TValue & {
  readonly [brand]: TName;
};

/**
 * The two identity layers of the project:
 *
 * - **In-game**: the seat number (`Player.seat`). Unique, frozen at game
 *   start, never renumbered (ProjectStructure.md §15 constraint 9) — plain
 *   and immutable by rule, so events, decisions and cross-layer references
 *   can key on it directly. Mid-game personnel changes are account↔seat
 *   rebindings in the room layer; core never learns about them.
 * - **Cross-game**: `AccountId`, owned by `packages/accounts`. Held here as
 *   shared vocabulary like `RoomId`; the account↔seat mapping is a lobby
 *   concern that freezes into the seat table handed to the engine at game
 *   start.
 */
export type AccountId = Brand<string, 'AccountId'>;

export type RoomId = Brand<string, 'RoomId'>;
export type GameId = Brand<string, 'GameId'>;
