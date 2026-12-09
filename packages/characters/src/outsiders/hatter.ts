import {RoleChangeError, type NightContext} from '@ticktale/core';
import {defineCharacter, characterName} from '../define-character.js';
import {confirmAction,impaired} from '../ability/ability.js';
import {informChangedRoles} from '../ability/role-mutation.js';
import {finishDemonTokenReplacement} from '../ability/demon-token.js';

async function exchange(ctx: NightContext): Promise<void> {
  if (ctx.state.hatterDueNight !== ctx.nightNumber) return;
  await ctx.action.run('changeCharacters', async () => {
    for (;;) {
      const demonSeats=new Set(ctx.demons().map(player=>player.seat));
      const players = ctx.players.filter(player => (player.actualAlive??player.alive) && (player.team === 'minion' || demonSeats.has(player.seat)));
      const mutations: {seat: number; nextRole: string}[] = [];
      for (const player of players) {
        const roles = ctx.scriptRoles.filter(role => role.team === (demonSeats.has(player.seat)?'demon':player.team));
        const role = await ctx.chooseFor(player).role({prompt: '帽匠死亡：选择一个新的同类型角色，或放弃保留当前角色', candidates: roles.map(role => ({...role, name: characterName(role.id) ?? role.id})), optional: true});
        if (role) mutations.push({seat: player.seat, nextRole: role.id});
      }
      try {
        await confirmAction(ctx, {action: 'changeCharacters', targets: mutations.map(change => change.seat), roles: mutations.map(change => change.nextRole), ...(!mutations.length ? {outcome: 'passed'} : {})});
        if (ctx.state.hatterDueNight !== ctx.nightNumber) return;
        const previousHolder=ctx.demonHolder()?.seat;
        const known = await ctx.changeRoles(mutations, {enforceRoleLimits: true});
        await finishDemonTokenReplacement(ctx,previousHolder,mutations);
        await ctx.update(draft => {delete draft.state.hatterDueNight;});
        await informChangedRoles(ctx, known); ctx.action.resolve({outcome: mutations.length ? 'effective' : 'passed'}); return;
      } catch (error) {if (!(error instanceof RoleChangeError)) throw error;}
    }
  });
}
export const hatter = defineCharacter('hatter', '帽匠', {team: 'outsider', order: 14, actsWhileDead: true,
  hooks: {
    onNightSchedule: view => view.state.hatterDueNight === view.nightNumber ? [{order: 14, action: exchange}] : [],
    onDeath: async ctx => {
      if (impaired(ctx) || ctx.ability.mode !== 'actual') return;
      await ctx.update(draft => {draft.state.hatterDueNight = ctx.clock.nightNumber;});
      if (ctx.clock.phase === 'night') await exchange(Object.assign(ctx, {nightNumber: ctx.clock.nightNumber}));
    },
    onDawn: async ctx => {await ctx.update(draft => {delete draft.state.hatterDueNight;});},
    onAbilityLost: async (ctx, event) => {if (event.reason !== 'death') await ctx.update(draft => {delete draft.state.hatterDueNight;});},
  },
});
