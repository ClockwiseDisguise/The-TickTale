import type { DeathEvent, NightContext, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { clearBmrMalady, synchronizeBmrMalady, type BmrMaladyRecord } from '../ability/bmr-malady.js';
import { clearLleechExtraDay } from '../interactions/lleech/mastermind.js';
const record = (ctx: PluginContext) => ctx.state.lleech as (BmrMaladyRecord & { disabled?: boolean }) | undefined;
async function checkHost(ctx: PluginContext, event?: DeathEvent): Promise<void> {
  const current = record(ctx);
  if (!current || current.disabled || !ctx.self.alive || !ctx.ability.active || impaired(ctx)) return;
  const host = ctx.players.find(p => p.seat === current.target);
  if (!host || (host.alive || host.actualAlive) || ctx.state.hostExecutionNight) return;
  if (event && await ctx.interactions.interceptDeathLink(event)) return;
  await ctx.kill(ctx.self, { tags: ['pierce'], hostSeat: host.seat });
}
async function prepare(ctx: NightContext): Promise<void> {
  if (record(ctx) || !ctx.self.alive || !ctx.ability.active) return;
  await ctx.action.run('host', async () => {
    const target = await ctx.choose.player({ choicePurpose: 'host', prompt: '痢蛭：选择宿主，他持续中毒', candidates: ctx.players.filter(p => ctx.nightNumber === 1 || (p.alive || p.actualAlive)).map(playerRef) });
    await confirmAction(ctx, { action: 'host', targetSeat: target.seat });
    if (ctx.ability.mode === 'simulated' || !ctx.ability.active || !ctx.self.alive) return;
    await ctx.update(d => { const effectId = d.effects.create({ target, kind: 'poisoned', key: 'lleech-host' });
      d.state.lleech = { target: target.seat, effectId } satisfies BmrMaladyRecord;
      if (impaired(ctx) && target.seat !== ctx.self.seat) d.effects.suspend(effectId, { reason: 'source-impaired' }); });
    const hosts = ctx.gameFlags.get('lleech.hosts') as Record<string, { owner: number; host: number }> | undefined;
    await ctx.gameFlags.set('lleech.hosts', { ...hosts, [ctx.ability.instanceId]: { owner: ctx.self.seat, host: target.seat } });
    await checkHost(ctx);
  });
}
async function attack(ctx: NightContext): Promise<void> {
  await prepare(ctx);
  const succession = ctx.gameFlags.get('rulianshi.host') as {seat:number;night:number} | undefined;
  if (succession?.seat === ctx.self.seat && succession.night === ctx.nightNumber) return;
  if (!ctx.self.alive || !ctx.ability.active || record(ctx)?.disabled) return;
  await ctx.action.run('kill', async () => {
    const target = await ctx.choose.player({ prompt: '痢蛭：选择一名玩家，他死亡', candidates: ctx.players.map(playerRef) });
    ctx.attack.record({ kind: 'attack', targets: [target.seat] });
    await confirmAction(ctx, { action: 'kill', targets: [target.seat], impaired: impaired(ctx), ...await ctx.preview.death(target) });
    if (impaired(ctx) || !ctx.self.alive || !ctx.ability.active) return;
    await ctx.kill(target);
  });
}
export const lleech = defineCharacter('lleech', '痢蛭', {
  team: 'demon', firstNightOrder: 52, order: 178,
  hooks: { onFirstNight: prepare, onNight: attack,
    onNightSchedule: view => view.state.hostExecutionNight === view.nightNumber ? [{
      order: 135, action: async ctx => {
        await ctx.update(d => { delete d.state.hostExecutionNight; });
        await ctx.kill(ctx.self, { tags: ['pierce'] });
      },
    }] : [],
    winCondition: (ctx, event) => ctx.interactions.winCondition(event),
    onOtherDeath: async (ctx, event) => { if (record(ctx)?.target === event.player.seat) await checkHost(ctx, event); },
    onStatusChanged: async (ctx, event) => { await synchronizeBmrMalady(ctx, event, record(ctx)); if (event.player.seat === ctx.self.seat) await checkHost(ctx); },
    onAbilityLost: async ctx => { await clearLleechExtraDay(ctx); await clearBmrMalady(ctx, 'lleech');
      if (ctx.state.hostExecutionNight) await ctx.update(d => { delete d.state.hostExecutionNight; });
      const hosts = { ...(ctx.gameFlags.get('lleech.hosts') as Record<string, { owner: number; host: number }> | undefined) };
      delete hosts[ctx.ability.instanceId]; await ctx.gameFlags.set('lleech.hosts', hosts); },
    passive: { deathImmunity: (ctx, intent) => intent.target.seat === ctx.self.seat && ctx.ability.active && !impaired(ctx) && !record(ctx)?.disabled
      && !!ctx.players.find(p => p.seat === record(ctx)?.target && (p.alive || p.actualAlive)) },
  },
});
