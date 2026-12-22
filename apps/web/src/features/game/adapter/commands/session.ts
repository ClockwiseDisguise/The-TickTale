import type { CommandContext, CommandHandlers } from './context';

export function createSessionHandlers(ctx: CommandContext) {
  return {
    tick: () => {},
    refresh: () => ctx.send({ type: 'session.get', payload: { roomId: ctx.roomId } }),
    loadHistory: (command) => {
      const key = command.key;
      if (key && key !== 'all' && !/^[ND][1-9]\d*$/.test(key)) throw new Error('历史阶段无效');
      ctx.journal.loadEarlier(key as `N${number}` | `D${number}` | 'all' | undefined);
    },
  } satisfies Partial<CommandHandlers>;
}
