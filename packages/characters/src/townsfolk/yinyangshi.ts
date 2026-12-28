import type { NightContext } from '@ticktale/core';
import { characterName, defineCharacter } from '../define-character.js';
import { firstInformationHooks } from '../ability/experimental-information.js';
import { adjustableInformation, impaired, forcedFalseInformation, informationOverride } from '../ability/ability.js';

async function learn(ctx: NightContext) {
  await ctx.action.run('information', async () => {
    const present = new Set<string>();
    for (const p of ctx.players) present.add((await ctx.registration.identity(p, 'role', 'firstNightInformation')).role);
    const good = ctx.scriptRoles.filter(r => r.team === 'townsfolk' || r.team === 'outsider');
    const evil = ctx.scriptRoles.filter(r => r.team === 'minion' || r.team === 'demon');
    const groups = [good, good, evil, evil];
    const forced = forcedFalseInformation(ctx);
    const unrestricted = !forced && adjustableInformation(ctx);
    const override = informationOverride(ctx);
    const selected: string[] = [];
    // The possible number of in-play markers is an interval. Check completability
    // in two small pools, without constructing a Cartesian product of quadruples.
    function feasible(chosen: string[]) {
      let low = chosen.filter(id => present.has(id)).length;
      let high = low;
      for (const group of [good,evil]) {
        const left = group.filter(r => !chosen.includes(r.id));
        const need = 2 - group.length + left.length;
        if (left.length < need) return false;
        const inPlay = left.filter(r => present.has(r.id)).length;
        low += Math.max(0, need - (left.length - inPlay));
        high += Math.min(need, inPlay);
      }
      return unrestricted || (forced ? low !== 2 || high !== 2 : low <= 2 && high >= 2);
    }
    for (const [i,group] of groups.entries()) {
      const candidates = group.filter(r => !selected.includes(r.id) && feasible([...selected,r.id]));
      if (!candidates.length) {
        ctx.action.resolve({ outcome: 'noChange', reason: 'targetIneligible' });
        return;
      }
      const role = candidates.length === 1 ? candidates[0]! : await ctx.storyteller.decide({
        type: 'chooseRole', choiceContext: '阴阳师的四个角色', choiceIndex: i + 1, choiceTotal: 4,
        ...(override ? { reference: override } : {}),
        prompt: `阴阳师：请选择第 ${i % 2 + 1} 个${i < 2 ? '善良' : '邪恶'}角色。${unrestricted ? '信息可以不准确。' : forced ? '在场数不能为二。' : '恰好两个在场。'}已选：${selected.map(characterName).join('、') || '无'}`,
        candidates: candidates.map(r => ({ ...r, name: characterName(r.id) ?? r.id })),
      });
      selected.push(role.id);
    }
    const roles = [...ctx.random.shuffle(selected)];
    await ctx.inform({ type: 'yinyangshiRoles', roles });
    const accurate = selected.filter(r => present.has(r)).length === 2;
    ctx.action.resolve({ outcome: accurate || (override && !impaired(ctx)) ? 'effective' : 'ineffective' });
  });
}

export const yinyangshi = defineCharacter('yinyangshi', '阴阳师', {
  team: 'townsfolk', firstNightOrder: 278,
  hooks: firstInformationHooks('divinerInformed', 278, learn),
});
