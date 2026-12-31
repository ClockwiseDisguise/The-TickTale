import type { NightContext, PluginContext } from '@ticktale/core';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';
import { roleChangePlayers } from '../ability/role-mutation.js';

interface BarberRecord { readonly dueNight: number }

async function exchange(ctx: NightContext): Promise<void> {
  const pending = ctx.state.barber as BarberRecord | undefined;
  if (!pending || pending.dueNight !== ctx.nightNumber) return;
  await ctx.action.run('exchange', async () => {
    await ctx.update(draft => { delete draft.state.barber; });
    const demons = ctx.demons().filter(player => player.alive);
    if (!demons.length) { ctx.action.resolve({ outcome: 'noChange' }); return; }
    const demon = demons.length === 1 ? demons[0]! : (await ctx.storyteller.decide({
      type: 'choosePlayer', prompt: '理发师死亡：选择一名存活恶魔，由他决定是否交换角色',
      candidates: demons.map(playerRef), count: { min: 1, max: 1 },
    }))[0]!;
    const targets = await ctx.chooseFor(demon).players({
      prompt: '请选择两名玩家交换角色，或本次不使用：', choiceOperation: 'exchange',
      candidates: roleChangePlayers(ctx).filter(player => !ctx.demons().some(d => d.seat === player.seat) || player.seat === demon.seat).map(playerRef),
      count: 2, optional: true,
    });
    if (!targets) {
      await confirmAction(ctx, { action: 'exchange', outcome: 'passed', targets: [] });
      ctx.action.resolve({ outcome: 'passed' }); return;
    }
    await confirmAction(ctx, { action: 'exchange', targets: targets.map(player => player.seat) });
    const [first, second] = targets.map(target => ctx.players.find(player => player.seat === target.seat)!);
    const role = first!.role;
    const known = await ctx.changeRoles([{seat: first!.seat, nextRole: second!.role}, {seat: second!.seat, nextRole: role}]);
    for (const target of targets) {
      const current = ctx.players.find(player => player.seat === target.seat)!;
      await ctx.informPlayer(current, { type: 'identity', ...(known.get(target.seat) ?? { role: current.role, alignment: current.alignment }) });
    }
    ctx.action.resolve({ outcome: 'effective', targetSeat: first!.seat });
  });
}

async function recordDeath(ctx: PluginContext): Promise<void> {
  await ctx.update(draft => {
    delete draft.state.barber;
    if (!impaired(ctx)) draft.state.barber = { dueNight: ctx.clock.nightNumber } satisfies BarberRecord;
  });
}

export const barber = defineCharacter('barber', '理发师', {
  team: 'outsider', order: 226, actsWhileDead: true,
  hooks: {
    onDeath: recordDeath, onNight: exchange,
    onAbilityLost: async (ctx, event) => {
      if (event.reason === 'roleChange') await ctx.update(draft => { delete draft.state.barber; });
    },
    onDawn: async ctx => { await ctx.update(draft => { delete draft.state.barber; }); },
  },
});
