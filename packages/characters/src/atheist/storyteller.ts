import { STORYTELLER_SEAT, type CharacterPlugin, type NightContext } from '@ticktale/core';
import { usableAbilities } from './abilities.js';
import { atheistId, isAtheistGame } from './presence.js';

export const storytellerGrants: NonNullable<CharacterPlugin['storytellerGrants']> = {
  allowTarget: (ability, target) => target !== atheistId || (ability !== 'pithag' && ability !== 'mengpo'),
  allowScriptRole: (ability, role, team) => ability !== 'pithag' ||
    (role !== atheistId && (team === 'townsfolk' || team === 'outsider')),
};

function selection(allowed: ReadonlySet<string>) {
  return { parse(input: unknown): string[] {
    if (!Array.isArray(input) || input.length > allowed.size || new Set(input).size !== input.length
      || input.some(id => typeof id !== 'string' || !allowed.has(id))) throw new Error('请选择列表中不重复的能力。');
    return [...input];
  } };
}

export async function chooseAbilities(ctx: NightContext) {
  if (!isAtheistGame(ctx) || !ctx.ability.active || ctx.self.role !== atheistId) return;
  const current = (ctx.grantedAbilities ?? []).filter(g => g.seat === STORYTELLER_SEAT && g.sourceRole === atheistId);
  const selected = current.map(g => g.role);
  const allowed = new Set((ctx.abilityCandidates ?? ctx.scriptRoles.map(r => r.id)).filter(id => {
    const team = ctx.character(id)?.team;
    return (team === 'minion' || team === 'demon') && Object.hasOwn(usableAbilities, id)
      && !ctx.interactions.informationPrerequisite('grantForbidden.' + id);
  }));
  if (!allowed.size && !selected.length) return;
  await ctx.action.run('chooseAbilities', async () => {
    const next = await ctx.storyteller.decide({
      type: 'freeform', prompt: '选择说书人本夜至明天白天持有的能力。可多选、清空或保持不变。已保留的能力继续原有进度。',
      form: { type: 'abilitySet', allowedRoleIds: [...allowed], selected: selected.filter(id => allowed.has(id)) },
      schema: selection(allowed),
    });
    for (const grant of current) {
      if (!next.includes(grant.role)) await ctx.revokeAbility!(grant.id);
    }
    for (const role of next) {
      if (selected.includes(role)) continue;
      await ctx.grantAbility!({
        seat: STORYTELLER_SEAT, role, impairmentMode: 'none', persistAfterGranterDeath: true,
        // 限次能力使用稳定的存储位置，不能靠反复移除来刷新。
        ...(role === 'assassin' ? { statePath: [atheistId, role] } : {}),
      });
    }
  });
}
