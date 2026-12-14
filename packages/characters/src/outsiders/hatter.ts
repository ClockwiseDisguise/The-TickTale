import {RoleChangeError, type NightContext} from '@ticktale/core';
import {defineCharacter, characterName} from '../define-character.js';
import {confirmAction,impaired} from '../ability/ability.js';
import {informChangedRoles} from '../ability/role-mutation.js';
import {finishDemonTokenReplacement} from '../ability/demon-token.js';
import {legionBatch} from '../interactions/legion/shared-policy.js';
import {creationCandidates} from '../interactions/leviathan/creation.js';

async function exchange(ctx: NightContext): Promise<void> {
  if (ctx.state.hatterDueNight !== ctx.nightNumber || ctx.players.some(player => player.role === 'legion')) return;
  await ctx.action.run('changeCharacters', async () => {
    for (;;) {
      const demonSeats=new Set(ctx.demons().map(player=>player.seat));
      const players = ctx.players.filter(player => (player.actualAlive??player.alive)
        && (demonSeats.has(player.seat) || player.team === 'minion' && !ctx.character(player.role)?.recognition?.concealsTeam));
      const spareMinion = ctx.scriptRoles.some(role => role.team === 'minion' && !ctx.players.some(player => player.role === role.id));
      const mutations: {seat: number; nextRole: string}[] = [];
      for (const player of players) {
        const roles = creationCandidates(ctx).filter(role => role.team === (demonSeats.has(player.seat)?'demon':player.team)
          && (role.id !== 'lil-monsta' || spareMinion && !ctx.demonHolder()));
        if (!roles.length) continue;
        const role = await ctx.chooseFor(player).role({prompt: '请选择一个同类型的新角色，或保留原角色。', candidates: roles.map(role => ({...role, name: characterName(role.id) ?? role.id})), optional: true});
        if (role && role.id !== player.role) mutations.push({seat: player.seat, nextRole: role.id});
      }
      if (mutations.filter(change => change.nextRole === 'lil-monsta').length > 1) continue;
      try {
        await confirmAction(ctx, {action: 'changeCharacters', targets: mutations.map(change => change.seat), roles: mutations.map(change => change.nextRole), ...(!mutations.length ? {outcome: 'passed'} : {})});
        if (ctx.state.hatterDueNight !== ctx.nightNumber || ctx.players.some(player => player.role === 'legion')) return;
        const previousHolder=ctx.demonHolder()?.seat;
        const batch = legionBatch(ctx, mutations);
        const known = await ctx.changeRoles(batch, {enforceRoleLimits: true});
        await finishDemonTokenReplacement(ctx,previousHolder,batch);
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
      if (impaired(ctx) || ctx.ability.mode !== 'actual' || ctx.players.some(player => player.role === 'legion')) return;
      await ctx.update(draft => {draft.state.hatterDueNight = ctx.clock.nightNumber;});
      if (ctx.clock.phase === 'night') await exchange(Object.assign(ctx, {nightNumber: ctx.clock.nightNumber}));
    },
    onDawn: async ctx => {await ctx.update(draft => {delete draft.state.hatterDueNight;});},
    onAbilityLost: async (ctx, event) => {if (event.reason !== 'death') await ctx.update(draft => {delete draft.state.hatterDueNight;});},
  },
});
