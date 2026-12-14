import {RoleChangeError, type NightContext} from '@ticktale/core';
import {defineCharacter, characterName} from '../define-character.js';
import {confirmAction, impaired, playerRef} from '../ability/ability.js';
import {informChangedRoles} from '../ability/role-mutation.js';
import {finishDemonTokenReplacement} from '../ability/demon-token.js';

async function act(ctx: NightContext): Promise<void> {
  if (!ctx.self.alive || !ctx.ability.active || ctx.state.engineerUsed === true) return;
  await ctx.action.run('reconfigure', async () => {
    for (;;) {
      const minions = ctx.players.filter(player => player.team === 'minion');
      const demons = ctx.demons().filter(player => (player.actualAlive ?? player.alive));
      const available = ctx.scriptRoles.filter(role => role.team === 'minion' && minions.length > 0 || role.team === 'demon' && demons.length > 0);
      const first = await ctx.choose.role({prompt: '工程师：选择要在场的爪牙或恶魔角色；可放弃以保留机会', candidates: available.map(role => ({...role, name: characterName(role.id) ?? role.id})), optional: true});
      if (!first) {
        await confirmAction(ctx, {action: 'reconfigure', outcome: 'passed', targets: []});
        ctx.action.resolve({outcome: 'passed'}); return;
      }
      const roles = [first];
      if (first.team === 'minion') for (let index = 1; index < minions.length; index++) {
        const remaining = available.filter(role => role.team === 'minion' && !roles.some(chosen => chosen.id === role.id));
        if (!remaining.length) throw new Error('工程师：剧本中没有足够的不重复爪牙角色');
        roles.push(await ctx.choose.role({prompt: '工程师：补齐其余不重复的爪牙角色', candidates: remaining.map(role => ({...role, name: characterName(role.id) ?? role.id}))}));
      }
      if (impaired(ctx) || !ctx.ability.active || !ctx.self.alive) {
        await ctx.update(draft => {draft.state.engineerUsed = true;});
        ctx.action.resolve({outcome: 'ineffective', reason: 'impaired'}); return;
      }
      const targets = first.team === 'minion' ? [...minions] : [...demons];
      const mutations: {seat: number; nextRole: string}[] = [];
      for (const role of roles) {
        const [target] = await ctx.storyteller.decide({type: 'choosePlayer', prompt: `工程师：谁将变成${characterName(role.id) ?? role.name}？`, candidates: targets.map(playerRef), count: {min: 1, max: 1}});
        if (!target) throw new Error('工程师：缺少换角座位');
        mutations.push({seat: target.seat, nextRole: role.id}); targets.splice(targets.findIndex(player => player.seat === target.seat), 1);
      }
      await confirmAction(ctx, {action: 'reconfigure', targets: mutations.map(change => change.seat), roles: mutations.map(change => change.nextRole)});
      try {
        const previousHolder=ctx.demonHolder()?.seat;
        const known = await ctx.changeRoles(mutations, {enforceRoleLimits: true});
        if(first.team==='demon')await finishDemonTokenReplacement(ctx,previousHolder,mutations);
        await ctx.update(draft => {draft.state.engineerUsed = true;});
        await informChangedRoles(ctx, known); ctx.action.resolve({outcome: 'effective'}); return;
      } catch (error) {if (!(error instanceof RoleChangeError)) throw error;}
    }
  });
}
export const engineer = defineCharacter('engineer', '工程师', {team: 'townsfolk', firstNightOrder: 44, order: 44,
  hooks: {onFirstNight: act, onNight: act,
    onAbilityLost: async (ctx, event) => {if (event.reason === 'roleChange') await ctx.update(draft => {delete draft.state.engineerUsed;});},
    onRevived: async ctx => {await ctx.update(draft => {delete draft.state.engineerUsed;});},
  },
});
