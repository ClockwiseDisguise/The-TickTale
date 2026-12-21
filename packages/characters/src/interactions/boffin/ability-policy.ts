import type { PluginContext } from '@ticktale/core';
import { hasSpareVillageIdiotToken } from '../../townsfolk/village-idiot.js';

/** Boffin's prohibited gifts are jinx policy, independent of the ability carrier. */
export function boffinGoodCandidates(ctx: PluginContext): readonly { id: string; team: 'townsfolk' | 'outsider' }[] {
  const forbidden = new Set(['drunk', 'heretic', 'ogre', 'politician', 'wudaozhe', 'xizi']);
  const hermitHasForbidden = ctx.scriptRoles.some(r => r.team === 'outsider' && forbidden.has(r.id));
  const base = ctx.scriptRoles.filter((r): r is { id: string; team: 'townsfolk' | 'outsider' } =>
    (r.team === 'townsfolk' || r.team === 'outsider') && !forbidden.has(r.id) && !(r.id === 'hermit' && hermitHasForbidden)
    && !ctx.players.some(p => p.role === r.id)
    && (r.id !== 'villageidiot' || hasSpareVillageIdiotToken(ctx))
    && !ctx.grantedAbilities?.some(g => g.seat === ctx.self.seat && g.role === r.id));
  const candidates = ctx.interactions.characterCandidates({ purpose: 'boffinGift', candidates: base.map(r => r.id) });
  return ctx.scriptRoles.filter((r): r is {id:string;team:'townsfolk'|'outsider'} =>
    candidates.includes(r.id) && (r.team === 'townsfolk' || r.team === 'outsider') && !forbidden.has(r.id));
}

export function boffinMayKnowGift(ctx: PluginContext): boolean {
  const own = ctx.grantedAbilities?.find(g => g.id === ctx.ability.instanceId);
  return own?.granter?.role !== 'alchemist' && ctx.gameFlags.get(`interaction.alchemist-boffin.hidden.${ctx.ability.instanceId}`) !== true;
}
