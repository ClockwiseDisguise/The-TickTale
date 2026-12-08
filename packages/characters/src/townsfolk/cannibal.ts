import type { AbilityInstanceId, EffectId, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { continuesAfterDeath } from '../ability/granted-lifecycle.js';
import { cannibalInheritedState } from '../interactions/cannibal/inheritance-policy.js';

interface Food { grant?: AbilityInstanceId; poison?: EffectId; role?: string }
const record = (ctx: PluginContext) => ctx.state.cannibal as Food | undefined;

export const cannibal = defineCharacter('cannibal', '食人族', {
  team: 'townsfolk',
  hooks: {
    onExecution: async (ctx, event) => {
      if (!ctx.self.alive || event.died !== true || !event.deceasedIdentity || event.player.seat === ctx.self.seat) return;
      // Register the executee while that same character still owns the death-time identity.
      // A death reaction may already have changed it; querying the replacement would eat a different person.
      const unchanged = ctx.players.find(p => p.seat === event.player.seat)?.role === event.deceasedIdentity.role;
      const registeredRole = unchanged ? await ctx.registration.identity(event.player, 'role', 'executedRole') : event.deceasedIdentity;
      const registeredAlignment = unchanged ? await ctx.registration.identity(event.player, 'alignment', 'executedRole') : event.deceasedIdentity;
      const previous = record(ctx);
      if (previous?.grant) await ctx.revokeAbility!(previous.grant, 'roleChange');
      let role = registeredRole.role;
      const evil = registeredAlignment.alignment === 'evil';
      await ctx.update(d => {
        if (previous?.poison) d.effects.end(previous.poison);
        d.state.cannibal = evil ? { poison: d.effects.create({ target: ctx.self.seat, kind: 'poisoned', key: 'cannibal-poison' }) } satisfies Food : {};
      });
      if (evil) {
        const candidates = ctx.scriptRoles.filter(r => (r.team === 'townsfolk' || r.team === 'outsider') && r.id !== 'cannibal');
        if (!candidates.length) return;
        const chosen = await ctx.storyteller.decide({ type: 'chooseRole', prompt: '食人族吃到邪恶玩家：选择其以为获得的能力（只进行模拟）', candidates: candidates.map(r => ({ ...r, name: r.id })) });
        role = chosen.id;
      }
      if (role === 'cannibal') return;
      const initial = await cannibalInheritedState(ctx, event, role);
      await ctx.update(d => { d.state.cannibalAbility = initial; });
      const own = ctx.grantedAbilities?.find(g => g.id === ctx.ability.instanceId);
      const grant = await ctx.grantAbility!({ role, statePath: [...(own?.statePath ?? []), 'cannibalAbility'], mode: evil ? 'simulated' : 'actual', hiddenFromOwner: true, impairmentMode: 'owner',
        persistAfterGranterDeath: true, persistAfterOwnerDeath: continuesAfterDeath(role) });
      await ctx.update(d => { Object.assign(d.state.cannibal as Food, { grant: grant.id, role }); });
    },
    onAbilityLost: async (ctx, event) => {
      const previous = record(ctx);
      if (previous?.poison) await ctx.update(d => { d.effects.end(previous.poison!); });
      if (event.reason === 'roleChange') await ctx.update(d => { delete d.state.cannibal; delete d.state.cannibalAbility; });
    },
  },
});
