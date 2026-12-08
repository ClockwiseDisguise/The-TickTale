import type { AbilityGranter, PluginContext } from '@ticktale/core';
import { playerRef } from '../../ability/ability.js';

const TRANSFER = ['fearmonger', 'goblin', 'scarlet-woman', 'spy', 'wraith'];

/** These jinxes change who receives the ability, rather than the Plague Doctor's character. */
export async function applyPlagueDoctorGrantJinx(ctx: PluginContext, role: string, granter?: AbilityGranter): Promise<boolean> {
  if (TRANSFER.includes(role)) {
    const candidates = ctx.players.filter(p => p.team === 'minion');
    if (!candidates.length) return true;
    const [chosen] = await ctx.storyteller.decide({ type: 'choosePlayer', prompt: `瘟疫医生相克：选择获得 ${role} 能力的爪牙`, candidates: candidates.map(playerRef), count: { min: 1, max: 1 } });
    if (chosen) {
      await ctx.grantAbility!({ seat: chosen.seat, role, impairmentMode: 'owner', persistAfterGranterDeath: true, ...(granter ? { granter } : {}) });
      await ctx.informPlayer(chosen, { type: 'roleInPlay', role });
    }
    return true;
  }
  if (role === 'baron') {
    const candidates = ctx.players.filter(p => p.seat !== ctx.self.seat);
    const targets = await ctx.storyteller.decide({ type: 'choosePlayer', prompt: '瘟疫医生／男爵：至多两名玩家变成外来者', candidates: candidates.map(playerRef), count: { min: 0, max: Math.min(2, candidates.length) } });
    for (const target of targets) {
      const pool = ctx.scriptRoles.filter(r => r.team === 'outsider' && !ctx.players.some(p => p.role === r.id));
      if (!pool.length) break;
      const chosen = await ctx.storyteller.decide({ type: 'chooseRole', prompt: '瘟疫医生／男爵：选择新的外来者角色', candidates: pool.map(r => ({ ...r, name: r.id })) });
      await ctx.changeRole(target, chosen.id);
    }
    return true;
  }
  if (role === 'boomdandy' || role === 'eviltwin' || role === 'marionette') {
    let candidates = ctx.players.filter(p => p.seat !== ctx.self.seat);
    if (role === 'marionette') {
      const seats = ctx.players.map(p => p.seat);
      candidates = candidates.filter(p => p.alignment === 'good' && ctx.players.some(d => d.team === 'demon'
        && [seats[(seats.indexOf(d.seat) + 1) % seats.length], seats[(seats.indexOf(d.seat) + seats.length - 1) % seats.length]].includes(p.seat)));
    }
    if (!candidates.length) return true;
    const [chosen] = await ctx.storyteller.decide({ type: 'choosePlayer', prompt: `瘟疫医生相克：选择变成 ${role} 的玩家`, candidates: candidates.map(playerRef), count: { min: 1, max: 1 } });
    if (chosen) await ctx.changeRole(chosen, role);
    return true;
  }
  return false;
}
