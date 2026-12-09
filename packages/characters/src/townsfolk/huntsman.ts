import type { NightContext } from '@ticktale/core';
import { characterName, defineCharacter } from '../define-character.js';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';

async function rescue(ctx: NightContext): Promise<void> {
  if (!ctx.self.alive || !ctx.ability.active || (ctx.state.usesRemaining?.huntsman ?? 1) <= 0) return;
  await ctx.action.run('rescue', async () => {
    const target = await ctx.choose.player({ prompt: '巡山人：选择一名存活玩家，或留空保留唯一一次机会', candidates: ctx.players.filter(p => p.alive).map(playerRef), optional: true });
    if (!target) {
      await confirmAction(ctx, { action: 'rescue', outcome: 'passed', targets: [] });
      ctx.action.resolve({ outcome: 'passed' }); return;
    }
    await confirmAction(ctx, { action: 'rescue', targets: [target.seat], impaired: impaired(ctx) });
    await ctx.update(d => { d.state.usesRemaining = { ...d.state.usesRemaining, huntsman: 0 }; });
    if (impaired(ctx) || !ctx.self.alive || !ctx.ability.active) { ctx.action.resolve({ outcome: 'ineffective', reason: 'impaired', targetSeat: target.seat }); return; }
    const identity = await ctx.registration.identity(target, 'role', 'selectedRole');
    if (identity.role !== 'damsel') { ctx.action.resolve({ outcome: 'noChange', targetSeat: target.seat }); return; }
    const inPlay = new Set(ctx.players.map(p => p.role));
    const candidates = ctx.scriptRoles.filter(r => r.team === 'townsfolk' && !inPlay.has(r.id)).map(r => ({ ...r, name: characterName(r.id) ?? r.id }));
    if (!candidates.length) { ctx.action.resolve({ outcome: 'noChange', reason: 'noTownsfolk', targetSeat: target.seat }); return; }
    const role = await ctx.storyteller.decide({ type: 'chooseRole', prompt: '巡山人：为落难少女选择一个不在场的镇民角色', candidates });
    if (!candidates.some(r => r.id === role.id)) throw new Error('巡山人：必须选择不在场镇民');
    const current = ctx.players.find(p => p.seat === target.seat);
    if (impaired(ctx) || !ctx.self.alive || !ctx.ability.active || !current?.alive) { ctx.action.resolve({ outcome: 'ineffective', reason: 'impaired', targetSeat: target.seat }); return; }
    const known = await ctx.changeRole(target, role.id);
    await ctx.informPlayer(target, { type: 'identity', ...(known ?? { role: role.id, alignment: current.alignment }) });
    ctx.action.resolve({ outcome: 'effective', targetSeat: target.seat });
  });
}
export const huntsman = defineCharacter('huntsman', '巡山人', { team: 'townsfolk', firstNightOrder: 124, order: 246,
  setup: { extraRoles: ['damsel'] }, hooks: { onFirstNight: rescue, onNight: rescue,
    onAbilityLost: async (ctx, event) => { if (event.reason === 'roleChange') await ctx.update(d => { if (d.state.usesRemaining) delete d.state.usesRemaining.huntsman; }); },
  } });
