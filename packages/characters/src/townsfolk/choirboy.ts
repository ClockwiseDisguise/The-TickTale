import type { DeathEvent, GameInformation, NightContext, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { informationRef, playerRef } from '../ability/ability.js';
import { planInformation } from '../ability/information-plan.js';
import { canReadWithoutPlayerKiller, demonKillerSeat } from '../ability/role-information.js';
import { characterSetupModifiers } from '../setup-modifiers.js';

async function observeDeath(ctx: PluginContext, event: DeathEvent): Promise<void> {
  if (!ctx.self.alive || !ctx.ability.active) return;
  const sourceSeat = demonKillerSeat(ctx, event);
  if (sourceSeat === undefined) return;
  const victim = ctx.players.find(player => player.seat === event.player.seat);
  if (!victim) return;
  // Possessing the King ability does not change a Philosopher's character.
  const diedAsKing = (event.deceasedIdentity?.role ?? victim.role) === 'king';
  // A death-time transformation must not replace the character that was killed.
  if (!diedAsKing && event.deceasedIdentity && event.deceasedIdentity.role !== victim.role) return;
  if (!diedAsKing && (await ctx.registration.identity(playerRef(victim), 'role', 'selectedRole')).role !== 'king') return;
  await ctx.update(draft => {
    draft.state.choirboyPending = [...(draft.state.choirboyPending as number[] | undefined ?? []), sourceSeat];
  });
}

async function learnDemon(ctx: NightContext): Promise<void> {
  if (!ctx.self.alive || !ctx.ability.active) return;
  const pending = (ctx.state.choirboyPending as readonly number[] | undefined) ?? [];
  for (const sourceSeat of pending) {
    const killer = ctx.players.find(player => player.seat === sourceSeat);
    if (killer || canReadWithoutPlayerKiller(ctx, sourceSeat)) await ctx.action.run('deathInformation', async () => {
      const seats = new Set(killer ? [sourceSeat, ...await ctx.interactions.informationCandidates({ kind: 'demon-killer', killer: playerRef(killer) })] : []);
      const all: GameInformation[] = ctx.players.map(player => ({ type: 'choirboyDemon', player: informationRef(player) }));
      const truthful = all.filter(message => message.type === 'choirboyDemon' && seats.has(message.player.seat));
      await planInformation(ctx, { prompt: '唱诗男孩：选择杀死国王的恶魔玩家', reads: [], messages: all,
        evaluate: () => truthful, consideredSeats: [...seats] });
    });
    await ctx.update(draft => { (draft.state.choirboyPending as number[]).shift(); });
  }
}

async function clear(ctx: PluginContext): Promise<void> {
  await ctx.update(draft => { delete draft.state.choirboyPending; });
}

export const choirboy = defineCharacter('choirboy', '唱诗男孩', {
  team: 'townsfolk', order: 238, setup: characterSetupModifiers.choirboy,
  hooks: { onNight: learnDemon, onOtherDeath: observeDeath, onDawn: clear, onRevived: clear, onAbilityLost: clear },
});
