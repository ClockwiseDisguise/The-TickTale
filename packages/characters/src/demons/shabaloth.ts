import type { NightContext, PluginContext } from '@ticktale/core';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';
import { scheduleDemonSetup } from './first-night.js';

interface ShabalothRecord {
  readonly selectedNight: number;
  readonly targets: readonly number[];
  readonly originActionId: string;
}
const record = (ctx: PluginContext) => ctx.state.shabaloth as ShabalothRecord | undefined;
const currentSource = (ctx: PluginContext) => ctx.self.alive && (ctx.ability.mode === 'simulated' || ctx.self.role === ctx.ability.role);

async function clear(ctx: PluginContext): Promise<void> {
  if (!record(ctx)) return;
  await ctx.update(draft => { delete draft.state.shabaloth; });
}

/** 回溯的是前夜实际选择，包含醉毒、被保护或原本已死亡的目标。 */
async function regurgitate(ctx: NightContext): Promise<void> {
  const previous = record(ctx);
  if (!previous || previous.selectedNight >= ctx.nightNumber) return;
  await clear(ctx);
  if (previous.selectedNight !== ctx.nightNumber - 1 || impaired(ctx) || !currentSource(ctx)) return;
  const candidates = ctx.players.filter(player => previous.targets.includes(player.seat) && !player.alive).map(playerRef);
  if (!candidates.length) return;
  await ctx.action.run('regurgitate', async () => {
    const [target] = await ctx.storyteller.decide({
      type: 'choosePlayer', prompt: '沙巴洛斯：可以复活一名前夜选择过且当前死亡的玩家，或留空不反刍',
      candidates, count: { min: 0, max: 1 },
    });
    if (!target) {
      ctx.action.resolve({ outcome: 'passed', originActionId: previous.originActionId });
      return;
    }
    if (impaired(ctx) || !currentSource(ctx)) {
      ctx.action.resolve({ outcome: 'ineffective', reason: 'impaired', targetSeat: target.seat, originActionId: previous.originActionId });
      return;
    }
    const current = ctx.players.find(player => player.seat === target.seat)!;
    if (current.alive) {
      ctx.action.resolve({ outcome: 'noChange', targetSeat: target.seat, originActionId: previous.originActionId });
      return;
    }
    const wasAlive = current.actualAlive ?? current.alive;
    await ctx.revive(target);
    const after = ctx.players.find(player => player.seat === target.seat)!;
    ctx.action.resolve({ outcome: !wasAlive && (after.actualAlive ?? after.alive) ? 'effective' : 'noChange', targetSeat: target.seat, originActionId: previous.originActionId });
  }, { parentActionId: previous.originActionId });
}

async function attack(ctx: NightContext): Promise<void> {
  if (!currentSource(ctx)) return;
  return ctx.action.run('kill', async () => {
    const chosen: number[] = [];
    let deaths = 0;
    // 每次选择后立即结算，前一刀及莽夫等选择反应会影响后一刀。
    for (let index = 0; index < 2 && currentSource(ctx); index++) {
      const target = await ctx.choose.player({
        choiceOperation: 'kill', choiceIndex: index + 1, choiceTotal: 2,
        prompt: `沙巴洛斯：选择第 ${index + 1} 名玩家，他死亡`,
        candidates: ctx.players.filter(player => !chosen.includes(player.seat)).map(playerRef),
      });
      chosen.push(target.seat);
      ctx.attack.record({ kind: 'attack', targets: [target.seat] });
      if (currentSource(ctx)) await ctx.update(draft => {
        draft.state.shabaloth = { selectedNight: ctx.nightNumber, targets: [...chosen], originActionId: ctx.action.id! } satisfies ShabalothRecord;
      });
      await confirmAction(ctx, { action: 'kill', attackNumber: index + 1, targets: [target.seat], impaired: impaired(ctx), ...await ctx.preview.death(target, { tags: ['demon-ability'] }), outcome: 'passive-protection-only' }, { confirmationPolicy: 'routine' });
      if (impaired(ctx) || !currentSource(ctx)) continue;
      const result = await ctx.kill(target, { tags: ['demon-ability'] });
      deaths += result.actuallyDied.length;
    }
    ctx.action.resolve({ outcome: deaths ? 'effective' : impaired(ctx) ? 'ineffective' : 'noChange', ...(impaired(ctx) ? { reason: ctx.ability.mode === 'simulated' ? 'simulated' : 'impaired' } : {}) });
  });
}

export const shabaloth = defineCharacter('shabaloth', '沙巴洛斯', {
  team: 'demon', order: 160,
  hooks: {
    onNight: attack,
    onNightSchedule: view => view.nightNumber === 1
      ? scheduleDemonSetup(view)
      : [{ order: 159, action: regurgitate }],
    onAbilityLost: clear,
  },
});
