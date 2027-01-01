import type { NightContext, PluginContext } from '@ticktale/core';
import { confirmAction, impaired, informationRef, playerRef } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';

interface HarpyTask {
  readonly first: number;
  readonly second: number;
  readonly startsDay: number;
}

const task = (ctx: PluginContext) => ctx.state.harpy as HarpyTask | undefined;
function currentTask(ctx: PluginContext) {
  const marked = task(ctx);
  return marked && marked.startsDay <= ctx.clock.dayNumber ? marked : undefined;
}

async function clear(ctx: PluginContext): Promise<void> {
  if (task(ctx)) await ctx.update(draft => { delete draft.state.harpy; });
}

async function choose(ctx: NightContext): Promise<void> {
  if (!ctx.ability.active) return;
  await ctx.action.run('madness', async () => {
    // 旧任务在来源真正再次行动时结束；醉毒行动也会结束旧任务。
    await clear(ctx);
    const [first, second] = await ctx.choose.players({
      prompt: '鹰身女妖：依次选择两名不同玩家（可以选择死者），第一名玩家须疯狂地证明第二名玩家邪恶',
      candidates: ctx.players.map(playerRef), count: 2,
    });
    if (!first || !second) throw new Error('鹰身女妖：必须选择两名不同玩家');
    await confirmAction(ctx, { action: 'madness', targets: [first.seat, second.seat], impaired: impaired(ctx) });
    if (!ctx.ability.active || impaired(ctx)) {
      ctx.action.resolve({ outcome: 'ineffective', targetSeat: first.seat });
      return;
    }
    await ctx.update(draft => {
      draft.state.harpy = { first: first.seat, second: second.seat, startsDay: ctx.nightNumber } satisfies HarpyTask;
    });
    await ctx.informAbilityPlayer(first, { type: 'madnessAlignment', player: informationRef(second), alignment: 'evil' }, { revealSource: true });
    ctx.action.resolve({ outcome: 'effective', targetSeat: first.seat });
  });
}

export const harpy = defineCharacter('harpy', '鹰身女妖', {
  team: 'minion', firstNightOrder: 106, order: 106,
  hooks: {
    onFirstNight: choose, onNight: choose,
    onAbilityLost: clear, onRevived: clear,
    madnessTasks: ctx => {
      const marked = currentTask(ctx);
      return marked ? [{ target: marked.first, accused: marked.second }] : [];
    },
    onMadness: async (ctx, event) => {
      const marked = currentTask(ctx);
      if (!marked || marked.first !== event.player.seat || !ctx.ability.active || impaired(ctx)) return;
      const candidates = ctx.players.filter(player =>
        (player.actualAlive ?? player.alive) && (player.seat === marked.first || player.seat === marked.second),
      ).map(playerRef);
      if (!candidates.length) return;
      await ctx.action.run('madness-death', async () => {
        const chosen = await ctx.storyteller.decide({
          type: 'choosePlayer',
          prompt: `请选择${marked.first}号和${marked.second}号中零至两名存活玩家死亡，将按顺序结算死亡。`,
          reference: { action: 'madness-death', targets: [marked.first, marked.second] },
          candidates, count: { min: 0, max: candidates.length },
        });
        if (!ctx.ability.active || impaired(ctx)) return;
        // 裁决确认后是同一批惩罚；来源先死也不能截断已选定的后续死亡。
        let died = false;
        for (const target of chosen) {
          const result = await ctx.kill(target);
          died ||= result.actuallyDied.length > 0;
        }
        ctx.action.resolve({ outcome: died ? 'effective' : 'noChange', targetSeat: marked.first });
      });
    },
  },
});
