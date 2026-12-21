import type { NightContext, NominationResponse, PlayerRef, PluginContext } from '@ticktale/core';
import { confirmAction, impaired, playerRef } from './ability.js';

/** 保留能力的亡骨魔爪牙仍按真实能力行动；模拟能力只能作出选择。 */
export function sourceActive(ctx: PluginContext): boolean {
  return ctx.ability.active;
}

export async function snvDemonKill(ctx: NightContext, name: string): Promise<void> {
  if (!sourceActive(ctx)) return;
  await ctx.action.run('kill', async () => {
    const target = await ctx.choose.player({ prompt: `${name}：选择一名玩家，他死亡`, candidates: ctx.players.map(playerRef) });
    ctx.attack.record({ kind: 'attack', targets: [target.seat] });
    await confirmAction(ctx, { action: 'kill', targets: [target.seat], impaired: impaired(ctx), ...await ctx.preview.death(target, { tags: ['demon-ability'] }), outcome: 'passive-protection-only' });
    if (!sourceActive(ctx) || impaired(ctx)) { ctx.action.resolve({ outcome: 'ineffective', targetSeat: target.seat }); return; }
    const result = await ctx.kill(target, { tags: ['demon-ability'] });
    ctx.action.resolve({ outcome: result.actuallyDied.some(player => player.seat === target.seat) ? 'effective' : 'noChange', targetSeat: target.seat });
  });
}

export async function adjudicateMadness(ctx: PluginContext, player: PlayerRef, evidence: string, role?: string,
  immediate?: { prompt: string; current: () => boolean }): Promise<NominationResponse | void> {
  if (!sourceActive(ctx) || impaired(ctx)) return;
  return ctx.action.run('madness', async () => {
    const ruling = await ctx.storyteller.decide({
      type: 'freeform',
      prompt: immediate?.prompt ?? (role ? `洗脑师：裁定 ${player.seat} 号是否未尽力证明自己是指定角色，并决定是否处决` : '畸形秀演员：裁定其是否正在证明自己是外来者，并决定是否处决'),
      form: { type: 'madness', player: playerRef(player), evidence, ...(role ? { role } : {}), ...(immediate ? { immediate: true as const } : {}) },
      reference: { action: 'madness', targets: [player.seat], evidence, ...(role ? { role } : {}) },
      schema: { parse(value: unknown): { execute: boolean } {
        if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 1 || typeof (value as { execute?: unknown }).execute !== 'boolean') throw new Error('madness ruling requires { execute: boolean }');
        return { execute: (value as { execute: boolean }).execute };
      } },
    });
    if (!sourceActive(ctx) || impaired(ctx)) return;
    const execute = ruling.execute && (!immediate || immediate.current());
    ctx.action.resolve({ outcome: execute ? 'scheduled' : 'noChange', targetSeat: player.seat });
    if (execute) return { immediateExecution: playerRef(player) };
  });
}

/** 两侧分别越过非镇民，死者仍占座且仍可中毒。 */
export function adjacentTownsfolk(ctx: PluginContext, seat: number, direction: 1 | -1): PlayerRef | undefined {
  const players = [...ctx.players].sort((a, b) => a.seat - b.seat);
  const origin = players.findIndex(player => player.seat === seat);
  for (let distance = 1; origin >= 0 && distance < players.length; distance++) {
    const player = players[(origin + direction * distance + players.length) % players.length]!;
    if (player.team === 'townsfolk') return playerRef(player);
  }
  return undefined;
}
