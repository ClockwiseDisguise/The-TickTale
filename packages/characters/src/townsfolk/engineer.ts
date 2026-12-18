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
      const candidates = available.map(role => ({...role, name: characterName(role.id) ?? role.id}));
      const plan = minions.length > 1 && enough && ctx.choose.roleSet
        ? await ctx.choose.roleSet({prompt: `请选择一个恶魔角色或 ${minions.length} 个不同的爪牙角色，也可保留机会。`, candidates},
          (['demon','minion'] as const).map(team => ({
            roles: candidates.filter(role => role.team === team).map(role => role.id), count: team === 'demon' ? 1 : minions.length,
          })).filter(set => set.roles.length))
        : undefined;
      const first = plan ? plan[0] : await ctx.choose.role({prompt: '请选择要在场的爪牙或恶魔角色，也可以保留机会。', candidates, optional: true});
      if (!first) {
        await confirmAction(ctx, {action: 'reconfigure', outcome: 'passed', targets: []});
        ctx.action.resolve({outcome: 'passed'}); return;
      }
      const roles = plan ? [...plan] : [first];
      // Older clients and reviewed abilities still submit one role at a time.
      if (first.team === 'minion') for (let index = roles.length; index < minions.length; index++) {
        const remaining = available.filter(role => role.team === 'minion' && !roles.some(chosen => chosen.id === role.id));
        roles.push(await ctx.choose.role({prompt: '请再选一个不同的爪牙角色。', candidates: remaining.map(role => ({...role, name: characterName(role.id) ?? role.id}))}));
      }
      if (impaired(ctx) || !ctx.ability.active || !ctx.self.alive) {
        await ctx.update(draft => {draft.state.engineerUsed = true;});
        ctx.action.resolve({outcome: 'ineffective', reason: 'impaired'}); return;
      }
      const targets = first.team === 'minion' ? [...minions] : [...demons];
      // 一次按顺序选定座位。若所有目标都要换角，最后一人的角色已唯一确定。
      const count = roles.length - Number(targets.length === roles.length);
      const names = roles.map(role => characterName(role.id) ?? role.name);
      const selected = count ? await ctx.storyteller.decide({
        type: 'choosePlayer', candidates: targets.map(playerRef), count: {min: count, max: count},
        ...(roles.length > 1 ? { fixedRoles: roles.map(role => role.id) } : {}),
        prompt: `${count === 1 ? '请选择' : '请依次选择'}变成${names.slice(0, count).join('、')}的玩家。`
          + (roles.length > count ? `另一名玩家变成${names[count]}。` : ''),
      }) : [];
      const last = targets.find(player => !selected.some(pick => pick.seat === player.seat));
      const mutations = roles.map((role, index) => {
        const target = selected[index] ?? last;
        if (!target) throw new Error('工程师：缺少换角座位');
        return {seat: target.seat, nextRole: role.id};
      });
      if (!count) await confirmAction(ctx, {action: 'reconfigure', targets: mutations.map(change => change.seat), roles: mutations.map(change => change.nextRole)});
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
