import type { AbilityInstanceId, CharacterPlugin, PluginContext } from '@ticktale/core';
import { characterName, defineCharacter } from '../define-character.js';
import { continuesAfterDeath } from '../ability/granted-lifecycle.js';
import { comesFromGrantedRole } from '../interactions/granted-source.js';
import { anonymousAnnouncement, anonymousClue, anonymousOption } from './clues.js';
import { actual, anonymousDay, dayActions, declare, invitation, visit } from './day.js';
import { amnesiacVisit } from './visit.js';

interface Memory { role: string; grant?: AbilityInstanceId }

function candidates(ctx: PluginContext) {
  return (ctx.abilityCandidates ?? ctx.scriptRoles.map(r => r.id)).flatMap(id => {
    const plugin = ctx.character(id);
    if (!plugin || id === 'amnesiac' || comesFromGrantedRole(ctx, id)
      || ctx.interactions.informationPrerequisite('grantForbidden.' + id)) return [];
    return [{ id, team: plugin.team, name: characterName(id) ?? id }];
  });
}

async function assign(ctx: PluginContext): Promise<void> {
  const memory = ctx.state.amnesiac as Memory | undefined;
  if (memory?.grant && ctx.grantedAbilities?.some(g => g.id === memory.grant)) return;
  await ctx.action.run('gainAbility', async () => {
    const role = memory?.role ?? (await ctx.storyteller.decide({
      type: 'chooseRole', prompt: '失忆者：请选择一项隐藏能力。后续撰写提示或暗号时，请避免透露能力名称或解释其作用。', candidates: candidates(ctx),
    }))?.id;
    if (!role || !ctx.ability.active) return;
    const persists = continuesAfterDeath(role) || ctx.character(role)?.actsWhileDead === true || role === 'goblin';
    await ctx.update(draft => { draft.state.amnesiac = { role }; });
    const grant = await ctx.grantAbility!({
      role, mode: ctx.ability.mode, impairmentMode: 'owner', hiddenFromOwner: true,
      persistAfterGranterDeath: persists, persistAfterOwnerDeath: persists,
    });
    await ctx.update(draft => {
      if (draft.state.amnesiac) (draft.state.amnesiac as Memory).grant = grant.id;
    });
  });
}

export const amnesiac: CharacterPlugin = defineCharacter('amnesiac', '失忆者', {
  team: 'townsfolk',
  maskGrants: {
    information: anonymousClue, announcement: anonymousAnnouncement, option: anonymousOption,
    factKey: key => key === 'banshee.activation' ? 'day.extraVotes' : undefined,
    day: anonymousDay, actual, visit, declare, invitation,
  },
  dayAbilities: dayActions,
  hooks: {
    onSetup: assign,
    onPrivateVisit: amnesiacVisit,
    onNightSchedule: view => view.ability.mode === 'simulated' && !view.state.amnesiac
      ? [{ order: 1, action: assign }] : [],
    onRevived: async ctx => {
      await ctx.update(draft => { delete draft.state.amnesiacDay; });
      await assign(ctx);
    },
    onAbilityLost: async (ctx, event) => {
      if (event.reason === 'death') return;
      await ctx.update(draft => { delete draft.state.amnesiac; delete draft.state.amnesiacDay; });
    },
  },
});
