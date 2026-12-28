import type { AbilityInstanceId, EffectId, PluginContext } from '@ticktale/core';
import { characterName, defineCharacter } from '../define-character.js';
import { continuesAfterDeath } from '../ability/granted-lifecycle.js';
import { comesFromGrantedRole } from '../interactions/granted-source.js';
import { disclosesVoteAbility, projectCannibalButler } from '../interactions/cannibal/butler-policy.js';
import { cannibalInheritedState } from '../interactions/cannibal/inheritance-policy.js';

interface Food { grant?: AbilityInstanceId; poison?: EffectId; role?: string }
const record = (ctx: PluginContext) => ctx.state.cannibal as Food | undefined;

export const cannibal = defineCharacter('cannibal', '食人族', {
  team: 'townsfolk',
  dayAbilities: { project: projectCannibalButler },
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
        const candidates = ctx.scriptRoles.filter(r => (r.team === 'townsfolk' || r.team === 'outsider')
          && r.id !== 'cannibal' && !comesFromGrantedRole(ctx, r.id));
        if (!candidates.length) return;
        const chosen = await ctx.storyteller.decide({ type: 'chooseRole', prompt: '被处决的是邪恶玩家。要让食人族以为自己获得了哪个角色的能力？',
          candidates: candidates.map(r => ({ ...r, name: characterName(r.id) ?? r.id })) });
        role = chosen.id;
      }
      if (role === 'cannibal' || comesFromGrantedRole(ctx, role)) return;
      const initial = await cannibalInheritedState(ctx, event, role, evil);
      await ctx.update(d => { d.state.cannibalAbility = initial; });
      const own = ctx.grantedAbilities?.find(g => g.id === ctx.ability.instanceId);
      const mode = evil ? 'simulated' : ctx.ability.mode;
      const grant = await ctx.grantAbility!({ role, statePath: [...(own?.statePath ?? []), 'cannibalAbility'], mode,
        hiddenFromOwner: !disclosesVoteAbility(role, mode), impairmentMode: 'owner',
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
