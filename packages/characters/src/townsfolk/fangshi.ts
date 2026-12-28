import { gameInformationSchema, type GameInformation, type NightContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { adjustableInformation, forcedFalseInformation, impaired, informationOverride, playerRef } from '../ability/ability.js';
import { booleanRuling } from '../ability/storyteller-questions.js';

async function act(ctx: NightContext) {
  if (!ctx.self.alive || !ctx.ability.active || ctx.state.fangshiSent) return;
  let due = ctx.state.fangshiNight;
  if (typeof due !== 'number') {
    due = await ctx.action.run('chooseNight', async () => {
      // One marker per player. Past nights cannot be selected on a late grant.
      const count = Math.max(1, ctx.players.length - ctx.nightNumber + 1);
      const options = Array.from({ length: count }, (_, i) => ({
        id: String(ctx.nightNumber + i), label: `第${ctx.nightNumber + i}夜`,
      }));
      ctx.awakenSelf();
      const choice = await ctx.collectChoices({
        seats: [ctx.self.seat], visibility: 'sealed', mode: 'sequential', choiceContext: '选择夜晚',
        prompt: '方士：选择一个夜晚，届时获知相同数量的在场角色',
        questionFor: () => ({ type: 'option', options }),
      });
      const value = choice.get(ctx.self.seat);
      if (!value) return;
      await ctx.update(draft => { draft.state.fangshiNight = Number(value); });
      ctx.action.resolve({ outcome: 'scheduled' });
      return Number(value);
    });
  }
  if (due !== ctx.nightNumber) return;
  await ctx.action.run('information', async () => {
    if (ctx.nightNumber > ctx.players.length) {
      const showAll = await ctx.storyteller.decide(booleanRuling(
        '方士所选夜数超过可展示的角色标记数。是否展示全部可用标记？',
        '按可用标记展示', '本次不展示', { night: ctx.nightNumber, markers: ctx.players.length }));
      if (!showAll) {
        await ctx.update(d => { d.state.fangshiSent = true; });
        ctx.action.resolve({ outcome: 'noChange' });
        return;
      }
    }
    const count = Math.min(ctx.nightNumber, ctx.players.length);
    const present = await readRoles(ctx);
    const truth: GameInformation = { type: 'fangshiRoles', roles: present.slice(0, count) };
    const force = forcedFalseInformation(ctx);
    let message: GameInformation;
    if (!force && !adjustableInformation(ctx)) {
      const markers = await ctx.storyteller.decide({
        type: 'choosePlayer', prompt: `方士：选择 ${count} 名玩家，仅向方士展示他们的角色`,
        candidates: ctx.players.map(playerRef), count: { min: count, max: count },
      });
      message = { type: 'fangshiRoles', roles: markers.map(marker => present[ctx.players.findIndex(p => p.seat === marker.seat)]!) };
    } else {
      const allowed = ctx.scriptRoles.map(r => r.id);
      const schema = { parse(value: unknown) {
        const ans = gameInformationSchema.parse(value);
        if (ans.type !== 'fangshiRoles' || ans.roles.length !== count || new Set(ans.roles).size !== count
          || ans.roles.some(role => !allowed.includes(role)) || (force && ans.roles.every(role => present.includes(role)))) {
          throw new Error('方士的信息须满足数量、剧本和当晚的真假限制');
        }
        return ans;
      } };
      message = await ctx.storyteller.decide({
        type: 'freeform', schema, prompt: `方士：选择 ${count} 个角色告知${force ? '，其中至少一个不在场' : ''}`,
        form: { type: 'roleListInformation', allowedRoleIds: allowed, minCount: count, maxCount: count, value: truth },
        reference: { reason: force ? 'vortox' : impaired(ctx) ? 'malady' : 'information', truth, present, ...informationOverride(ctx) },
      });
    }
    await ctx.inform(message);
    await ctx.update(draft => { draft.state.fangshiSent = true; });
    const falseInfo = message.roles.some(role => !present.includes(role));
    ctx.action.resolve({ outcome: falseInfo && (force || impaired(ctx)) ? 'ineffective' : 'effective', referenceMessage: falseInfo ? truth : message });
  });
}

async function readRoles(ctx: NightContext) {
  const roles: string[] = [];
  for (const player of ctx.players)
    roles.push((await ctx.registration.identity(player, 'role', 'firstNightInformation')).role);
  return roles;
}

export const fangshi = defineCharacter('fangshi', '方士', {
  team: 'townsfolk', firstNightOrder: 306, order: 306,
  hooks: {
    onFirstNight: act, onNight: act,
    onAbilityLost: async (ctx, event) => {
      if (event.reason === 'roleChange') await ctx.update(d => { delete d.state.fangshiNight; delete d.state.fangshiSent; });
    },
  },
});
