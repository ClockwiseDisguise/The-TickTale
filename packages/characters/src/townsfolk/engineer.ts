import {RoleChangeError, type NightContext} from '@ticktale/core';
import {defineCharacter, characterName} from '../define-character.js';
import {confirmAction, impaired, playerRef} from '../ability/ability.js';
import {informChangedRoles} from '../ability/role-mutation.js';
import {finishDemonTokenReplacement} from '../ability/demon-token.js';
import {legionBatch} from '../interactions/legion/shared-policy.js';

async function act(ctx: NightContext): Promise<void> {
  if (!ctx.self.alive || !ctx.ability.active || ctx.state.engineerUsed === true) return;
  await ctx.action.run('reconfigure', async () => {
    for (;;) {
      const minions = ctx.players.filter(player => player.team === 'minion');
      const demons = ctx.demons().filter(player => (player.actualAlive ?? player.alive));
      const enough = minions.length > 0 && ctx.scriptRoles.filter(role => role.team === 'minion').length >= minions.length;
      const available = ctx.scriptRoles.filter(role => role.team === 'minion' && enough || role.team === 'demon' && demons.length > 0);
      if (!available.length) return;
      const first = await ctx.choose.role({prompt: '请选择要在场的爪牙或恶魔角色，也可以保留机会。', candidates: available.map(role => ({...role, name: characterName(role.id) ?? role.id})), optional: true});
      if (!first) {
        await confirmAction(ctx, {action: 'reconfigure', outcome: 'passed', targets: []});
        ctx.action.resolve({outcome: 'passed'}); return;
      }
      const roles = [first];
      if (first.team === 'minion') for (let index = 1; index < minions.length; index++) {
        const remaining = available.filter(role => role.team === 'minion' && !roles.some(chosen => chosen.id === role.id));
        roles.push(await ctx.choose.role({prompt: '请再选一个不同的爪牙角色。', candidates: remaining.map(role => ({...role, name: characterName(role.id) ?? role.id}))}));
      }
      if (impaired(ctx) || !ctx.ability.active || !ctx.self.alive) {
        await ctx.update(draft => {draft.state.engineerUsed = true;});
        ctx.action.resolve({outcome: 'ineffective', reason: 'impaired'}); return;
      }
      const targets = first.team === 'minion' ? [...minions] : [...demons];
      const mutations: {seat: number; nextRole: string}[] = [];
      for (const role of roles) {
        // 最后一个座位已由此前的分配确定，整组对应关系仍交给说书人确认。
        const [target] = targets.length === 1 ? targets : await ctx.storyteller.decide({type: 'choosePlayer', prompt: `工程师：谁将变成${characterName(role.id) ?? role.name}？`, candidates: targets.map(playerRef), count: {min: 1, max: 1}});
        if (!target) throw new Error('工程师：缺少换角座位');
        mutations.push({seat: target.seat, nextRole: role.id}); targets.splice(targets.findIndex(player => player.seat === target.seat), 1);
      }
      await confirmAction(ctx, {action: 'reconfigure', targets: mutations.map(change => change.seat), roles: mutations.map(change => change.nextRole)});
      if (!ctx.ability.active || !ctx.self.alive || ctx.state.engineerUsed === true) return;
      if (impaired(ctx)) {
        await ctx.update(draft => {draft.state.engineerUsed = true;});
        ctx.action.resolve({outcome: 'ineffective', reason: 'impaired'}); return;
      }
      try {
        const previousHolder=ctx.demonHolder()?.seat;
        const batch = legionBatch(ctx, mutations);
        const known = await ctx.changeRoles(batch, {enforceRoleLimits: true});
        if(first.team==='demon')await finishDemonTokenReplacement(ctx,previousHolder,batch);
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
