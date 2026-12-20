import type { NightContext, PluginContext } from '@ticktale/core';
import { confirmAction, impaired } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';

const FIRST_NIGHT = 54;
type Mark = { target: number; hidden: boolean };
const mark = (ctx: PluginContext) => ctx.state.huapi as Mark | 'spent' | undefined;

async function chooseVictim(ctx: NightContext): Promise<void> {
  if (!ctx.ability.active || mark(ctx)) return;
  // A late reactivation must not reveal another, still unannounced night death.
  const candidates = ctx.publiclyAlive.map(seat => ({ seat, alive: true }));
  if (!candidates.length) return;
  await ctx.action.run('kill', async () => {
    const target = await ctx.choose.player({ prompt: '画皮：选择一名存活玩家，使他死亡但看起来仍活着', candidates });
    await confirmAction(ctx, {
      action: 'kill', targets: [target.seat], impaired: impaired(ctx), ...await ctx.preview.death(target),
    });
    await ctx.update(draft => { draft.state.huapi = 'spent'; });
    if (impaired(ctx) || !ctx.ability.active) {
      ctx.action.resolve({ outcome: 'ineffective', reason: 'impaired', targetSeat: target.seat });
      return;
    }
    // The initial attack must finish before we start watching for the next lethal hit.
    if (!ctx.players.some(player => player.seat === target.seat && player.alive)) {
      ctx.action.resolve({ outcome: 'noChange', targetSeat: target.seat });
      return;
    }
    const result = await ctx.kill(target, { secret: true });
    const died = result.actuallyDied.some(player => player.seat === target.seat);
    if (ctx.ability.active) await ctx.update(draft => {
      draft.state.huapi = { target: target.seat, hidden: died } satisfies Mark;
    });
    ctx.action.resolve({ outcome: died ? 'effective' : 'noChange', targetSeat: target.seat });
    if (result.actuallyDied.length) await ctx.checkWin();
  });
}

function watching(ctx: PluginContext, seat: number): boolean {
  const current = mark(ctx);
  if (!current || current === 'spent' || current.target !== seat || !ctx.ability.active || impaired(ctx)) return false;
  const target = ctx.players.find(player => player.seat === seat);
  return !!target?.alive && (!current.hidden || target.actualAlive === false);
}

export const huapi = defineCharacter('huapi', '画皮', {
  team: 'minion',
  firstNightOrder: FIRST_NIGHT,
  hooks: {
    onFirstNight: chooseVictim,
    passive: { deathPreview: (ctx, intent) => watching(ctx, intent.target.seat) },
    onNightSchedule: view => !view.state.huapi && (view.nightNumber > 1 || view.revived)
      ? [{ order: FIRST_NIGHT, onRevival: 'immediate', action: chooseVictim }] : [],
    onPreventDeath: async (ctx, intent) => {
      if (!watching(ctx, intent.target.seat)) return false;
      await ctx.action.run('revive', async () => {
        await ctx.update(draft => { delete draft.state.huapi; });
        await ctx.revive(intent.target);
        ctx.action.resolve({ outcome: 'effective', targetSeat: intent.target.seat });
        if (ctx.clock.phase === 'night') ctx.night.insert(chooseVictim, { order: Number.MAX_SAFE_INTEGER });
      });
      return true;
    },
    onOtherDeath: async (ctx, event) => {
      const current = mark(ctx);
      if (!current || current === 'spent' || current.target !== event.player.seat) return;
      await ctx.update(draft => { draft.state.huapi = 'spent'; });
    },
    onAbilityLost: ctx => ctx.update(draft => { delete draft.state.huapi; }),
  },
});
