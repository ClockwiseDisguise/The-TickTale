import type { PluginContext } from '@ticktale/core';
import { atheistId, isAtheistGame } from './presence.js';

// Only the storyteller's ruling may carry this marker. In particular, it is
// never part of the player's message, health, or ability instance.
export function atheistInformation(ctx: PluginContext) {
  return ctx.self.seat > 0 && ctx.gameFlags && isAtheistGame(ctx) ? { informationOverride: atheistId } : undefined;
}
