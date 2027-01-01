import type { Alignment, NightContext, PluginContext } from '@ticktale/core';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';

interface FearRecord { readonly target: number; readonly announcedTarget?: number; readonly winner?: Alignment; readonly resolvedExecution?: number; readonly committedExecution?:number }
const record = (ctx: PluginContext) => ctx.state.fearmonger as FearRecord | undefined;
async function clear(ctx: PluginContext): Promise<void> {
  if (record(ctx)) await ctx.update(draft => { delete draft.state.fearmonger; });
}
async function choose(ctx: NightContext): Promise<void> {
  await ctx.action.run('fear', async () => {
    const target = await ctx.choose.player({ prompt: '恐惧之灵：选择一名玩家；由你提名并处决他时，他的阵营落败', candidates: ctx.players.map(playerRef) });
    await confirmAction(ctx, { action: 'fear', targets: [target.seat], impaired: impaired(ctx) });
    const previous = record(ctx);
    const effective = ctx.ability.active && !impaired(ctx);
    const announce = effective && previous?.announcedTarget !== target.seat;
    await ctx.update(draft => {
      draft.state.fearmonger = { target: target.seat, ...(announce ? { announcedTarget: target.seat } : previous?.announcedTarget === undefined ? {} : { announcedTarget: previous.announcedTarget }) } satisfies FearRecord;
    });
    await ctx.interactions.onTargetsChosen([target]);
    if (announce) await ctx.announce('恐惧之灵选择了一名新玩家。');
    ctx.action.resolve({ outcome: effective ? 'effective' : 'ineffective', targetSeat: target.seat });
  });
}

export const fearmonger = defineCharacter('fearmonger', '恐惧之灵', {
  team: 'minion', firstNightOrder: 104, order: 104,
  hooks: {
    onFirstNight: choose, onNight: choose,
    onExecutionCommitted: async (ctx, event) => {
      const previous = record(ctx);
      if (!previous) return;
      const execution = ctx.history.executions.length + 1;
      const target = ctx.players.find(player => player.seat === event.player.seat)!;
      const effective = ctx.ability.active && !impaired(ctx) && event.nominator?.seat === ctx.self.seat && target.seat === previous.target;
      await ctx.update(draft => {
        const {winner:_winner,resolvedExecution:_resolved,...rest}=previous;
        draft.state.fearmonger={...rest,committedExecution:execution,
          ...(effective?{winner:target.alignment==='good'?'evil':'good',resolvedExecution:execution}:{})} satisfies FearRecord;
      });
    },
    onAbilityLost: async (ctx, event) => { if (event.reason === 'roleChange' || !record(ctx)?.winner) await clear(ctx); },
    onRevived: clear,
    onDeath: async (ctx, event) => {
      const previous = record(ctx);
      if (!previous) return;
      if (previous.committedExecution === ctx.history.executions.length + 1) return;
      // 非处决死亡时由 onAbilityLost 清理，保留能力的恐惧之灵仍记得上次公告的目标。
      if (impaired(ctx) || !event.tags.includes('execution') || event.executionNominator?.seat !== ctx.self.seat || previous.target !== ctx.self.seat) return;
      // 实际处决的死亡先于 execution 事件；不能因能力已随死亡失活漏掉自提名。
      await ctx.update(draft => {
        draft.state.fearmonger = { ...previous, winner: ctx.self.alignment === 'good' ? 'evil' : 'good', resolvedExecution: ctx.history.executions.length + 1 } satisfies FearRecord;
      });
    },
    onExecution: async (ctx, event) => {
      const previous = record(ctx);
      if (!previous) return;
      if (previous.committedExecution === ctx.history.executions.length) return;
      await ctx.update(draft => { delete (draft.state.fearmonger as FearRecord & { winner?: Alignment }).winner; });
      if (!ctx.ability.active || impaired(ctx) || event.nominator?.seat !== ctx.self.seat || event.player.seat !== previous.target) return;
      const target = ctx.players.find(player => player.seat === event.player.seat)!;
      await ctx.update(draft => { draft.state.fearmonger = { ...previous, winner: target.alignment === 'good' ? 'evil' : 'good', resolvedExecution: ctx.history.executions.length } satisfies FearRecord; });
    },
    winClaim: (ctx, event) => {
      const resolved = record(ctx);
      return event.trigger === 'execution' && resolved?.winner && resolved.resolvedExecution === ctx.history.executions.length
        ? { winner: resolved.winner, reason: 'fearmonger-executed' } : null;
    },
  },
});
