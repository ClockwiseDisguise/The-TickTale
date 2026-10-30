import type { GameAdapter } from '../src/features/game/model';

// Simulate a player's hand, then the system reaching that seat's deadline.
export function settleDemoVote(adapter: GameAdapter, yes: boolean, useDeadVote = false) {
  adapter.dispatch({ type: 'demoVote', yes, useDeadVote });
  adapter.dispatch({ type: 'tick', now: adapter.getSnapshot().deadline! });
}
