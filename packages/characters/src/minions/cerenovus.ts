import type { NightContext, PluginContext } from '@ticktale/core';
import { choosePlayerAndRole, confirmAction, impaired, playerRef } from '../ability/ability.js';
import { adjudicateMadness, sourceActive } from '../ability/snv-conditions.js';
import { characterName, defineCharacter } from '../define-character.js';

interface MadnessRecord { readonly target: number; readonly role: string; readonly startsDay: number; readonly untilDawn: number }
const records = (ctx: PluginContext) => (ctx.state.cerenovus as readonly MadnessRecord[] | undefined) ?? [];
const currentTasks = (ctx: PluginContext) => records(ctx).filter(record =>
  record.startsDay <= ctx.clock.dayNumber && record.untilDawn >= ctx.clock.nightNumber);

async function brainwash(ctx: NightContext): Promise<void> {
  if (!sourceActive(ctx)) return;
  await ctx.action.run('madness', async () => {
    const candidates = new Set(ctx.interactions.characterCandidates({purpose:'madness-role',
      candidates:ctx.scriptRoles.filter(role => role.team === 'townsfolk' || role.team === 'outsider').map(role => role.id)}));
    const { target, role } = await choosePlayerAndRole(ctx.choose,
      { prompt: '请选择一名玩家和明天要疯狂扮演的角色。', candidates: ctx.players.map(playerRef) },
      { prompt: '洗脑师：选择本次允许的疯狂角色', candidates: ctx.scriptRoles.filter(role => candidates.has(role.id)).map(role => ({ ...role, name: characterName(role.id) ?? role.id })) });
    await confirmAction(ctx, { action: 'madness', targets: [target.seat], role: role.id, impaired: impaired(ctx) });
    if (!sourceActive(ctx) || impaired(ctx)) { ctx.action.resolve({ outcome: 'ineffective', targetSeat: target.seat }); return; }
    const untilDawn = ctx.nightNumber + 1;
    await ctx.update(draft => { draft.state.cerenovus = [...records(ctx), { target: target.seat, role: role.id, startsDay: ctx.nightNumber, untilDawn } satisfies MadnessRecord]; });
    await ctx.informPlayer(target, { type: 'madness', source: 'cerenovus', role: role.id, untilDawn });
    ctx.action.resolve({ outcome: 'effective', targetSeat: target.seat });
  });
}

export const cerenovus = defineCharacter('cerenovus', '洗脑师', {
  team: 'minion', firstNightOrder: 102, order: 102,
  hooks: {
    onFirstNight: brainwash, onNight: brainwash,
    onDawn: async ctx => { await ctx.update(draft => { draft.state.cerenovus = records(ctx).filter(record => record.untilDawn > ctx.clock.dayNumber); }); },
    onAbilityLost: async ctx => { await ctx.update(draft => { delete draft.state.cerenovus; }); },
    madnessTasks: ctx => currentTasks(ctx).map(({ target, role }) => ({ target, role })),
    onMadness: async (ctx, event) => {
      if (event.executionAllowed === false) return;
      const marked = currentTasks(ctx).find(record => record.target === event.player.seat);
      if (!marked) return;
      return adjudicateMadness(ctx, event.player, event.evidence, marked.role);
    },
  },
});
