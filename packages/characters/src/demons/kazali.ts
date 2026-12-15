import {baseSetupComposition, RoleChangeError, type NightContext, type PluginContext} from '@ticktale/core';
import {defineCharacter, characterName} from '../define-character.js';
import {confirmAction, impaired, playerRef} from '../ability/ability.js';
import {kazaliFeasibleMinionChoices} from '../interactions/kazali/marionette.js';

async function assign(ctx: PluginContext): Promise<void> {
  if (!ctx.inPreSetup || ctx.ability.mode !== 'actual' || ctx.state.kazaliAssigned === true) return;
  const count = baseSetupComposition(ctx.players.length)?.minion;
  if (count === undefined) throw new Error('卡扎力：人数没有基础爪牙配比');
  await ctx.action.run('assignMinions', async () => {
    for (;;) {
    const targets = await ctx.choose.players({choiceOperation: 'assign', prompt: '卡扎力：选择将成为爪牙的玩家', candidates: ctx.players.filter(player => player.seat !== ctx.self.seat && player.alignment === 'good').map(playerRef), count});
    const mutations: {seat: number; nextRole: string; alignment: 'evil'}[] = [];
    let incomplete = false;
    for (const [index, target] of targets.entries()) {
      const candidates = kazaliFeasibleMinionChoices(ctx, targets.slice(index), ctx.scriptRoles.filter(role => role.team === 'minion' && !mutations.some(change => change.nextRole === role.id)));
      if (!candidates.length) {incomplete = true; break;}
      const chosen = await ctx.choose.role({choiceOperation: 'assign', choiceIndex: index + 1, choiceTotal: targets.length, prompt: `卡扎力：你想让${target.seat}号成为哪位爪牙？`, candidates: candidates.map(role => ({...role, name: characterName(role.id) ?? role.id}))});
      mutations.push({seat: target.seat, nextRole: chosen.id, alignment: 'evil'});
    }
    if (incomplete) continue;
    await confirmAction(ctx, {action: 'assignMinions', targets: mutations.map(change => change.seat), roles: mutations.map(change => change.nextRole)});
    const initial = ctx.players.map(player => ({seat: player.seat, role: player.role, instance: ctx.abilityInstanceIdFor(player)}));
    try {await ctx.changeRoles(mutations, {enforceRoleLimits: true});}
    catch (error) {if (error instanceof RoleChangeError) continue; throw error;}
    await ctx.gameFlags.set('interaction.kazali.initialParticipants', initial);
    await ctx.update(draft => {draft.state.kazaliAssigned = true;});
    ctx.action.resolve({outcome: 'effective'});
    return;
    }
  });
}
async function kill(ctx: NightContext): Promise<void> {
  if (!ctx.self.alive || !ctx.ability.active) return;
  await ctx.action.run('kill', async () => {
    const target = await ctx.choose.player({prompt: '卡扎力：选择一名玩家，他死亡', candidates: ctx.players.map(playerRef)});
    ctx.attack.record({kind: 'attack', targets: [target.seat]});
    await confirmAction(ctx, {action: 'kill', targets: [target.seat], impaired: impaired(ctx), ...await ctx.preview.death(target, {tags: ['demon-ability']})});
    if (!impaired(ctx) && ctx.self.alive && ctx.ability.active) await ctx.kill(target, {tags: ['demon-ability']});
  });
}
export const kazali = defineCharacter('kazali', '卡扎力', {team: 'demon', order: 184,
  setup: {outsiderDelta: 'any', deferredMinionSetup: true}, hooks: {onPreSetup: assign, onNight: kill},
});
