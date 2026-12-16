import type {PluginContext} from '@ticktale/core';
import {defineCharacter} from '../define-character.js';
import {continuesAfterDeath} from '../ability/granted-lifecycle.js';

async function dealIdentity(ctx: PluginContext) {
  if (!ctx.scriptRoles.some(role => role.id === 'drunk')) return;
  const previous = ctx.state.hermitDisguise;
  if (typeof previous === 'string') return {role: previous, alignment: ctx.self.alignment};
  const candidates = ctx.scriptRoles.filter(role => role.team === 'townsfolk');
  const notInPlay = candidates.filter(role => !ctx.players.some(player => player.role === role.id));
  if (!candidates.length) return;
  const chosen = await ctx.storyteller.decide({type: 'chooseRole', prompt: '隐士／酒鬼：选择其以为拥有的镇民身份；其他外来者能力照常生效', candidates: (notInPlay.length ? notInPlay : candidates).map(role => ({...role, name: role.id}))});
  await ctx.update(draft => {draft.state.hermitDisguise = chosen.id;});
  return {role: chosen.id, alignment: ctx.self.alignment};
}
function inheritedOutsiders(roles: readonly {id: string; team?: string}[]) {
  return roles.filter(role => role.team === 'outsider' && role.id !== 'hermit' && role.id !== 'drunk');
}

export const hermit = defineCharacter('hermit', '隐士', {
  team: 'outsider', setup: {outsiderDelta: [0, -1], initialization: 'beforeFirstNight'},
  dayAbilities: {
    project: view => {
      const inherited = inheritedOutsiders(view.scriptRoles ?? []).map(({id}) =>
        view.project({role: id, entries: view.entries, origin: view.origin}));
      const vote = inherited.find(part => part.vote)?.vote;
      return {
        abilities: inherited.flatMap(part => part.abilities),
        declarationRemaining: Object.assign({}, ...inherited.map(part => part.declarationRemaining)),
        ...(vote ? {vote} : {}),
      };
    },
  },
  hooks: {
    onDealIdentity: dealIdentity,
    onSetup: async ctx => {
      if (ctx.state.hermitInitialized) return dealIdentity(ctx);
      await ctx.update(draft => {draft.state.hermitInitialized = true;});
      const disguised = ctx.scriptRoles.some(role => role.id === 'drunk');
      for (const role of inheritedOutsiders(ctx.scriptRoles)) {
        // A known Hermit needs the real ability prompt and private receipt. Never deliver a second disguise.
        await ctx.grantAbility!({role: role.id, impairmentMode: 'owner', persistAfterGranterDeath: true,
          persistAfterOwnerDeath: continuesAfterDeath(role.id), hiddenFromOwner: disguised || role.id === 'lunatic'});
      }
      const identity = await dealIdentity(ctx);
      if (identity) await ctx.grantAbility!({role: identity.role, mode: 'simulated', hiddenFromOwner: true, persistAfterGranterDeath: true});
      return identity;
    },
    onAbilityLost: async (ctx, event) => {if (event.reason === 'roleChange') await ctx.update(draft => {delete draft.state.hermitInitialized; delete draft.state.hermitDisguise;});},
  },
});
