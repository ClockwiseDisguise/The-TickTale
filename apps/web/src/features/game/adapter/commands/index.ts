import type { CommandContext, CommandHandlers } from './context';
import { createDayHandlers } from './day';
import { createDecisionsHandlers } from './decisions';
import { createRoomHandlers } from './room';
import { createSessionHandlers } from './session';
import { createSetupHandlers } from './setup';

/** Merges every domain module; `satisfies CommandHandlers` rejects missing or mistyped commands. */
export function createCommandHandlers(ctx: CommandContext): CommandHandlers {
  return {
    ...createSessionHandlers(ctx),
    ...createRoomHandlers(ctx),
    ...createSetupHandlers(ctx),
    ...createDecisionsHandlers(ctx),
    ...createDayHandlers(ctx),
  } satisfies CommandHandlers;
}
