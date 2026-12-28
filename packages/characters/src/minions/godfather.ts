import { gameInformationSchema, STORYTELLER_SEAT, type GameInformation, type NightContext, type PluginContext } from '@ticktale/core';
import { adjustableInformation, confirmAction, impaired, informationOverride, learnInformation, playerRef } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';
import { characterSetupModifiers } from '../setup-modifiers.js';

interface GodfatherRecord { readonly resolvedDay: number }

/** 告知角色而不是座位；间谍等角色的登记可以影响列表。 */
async function learnOutsiders(ctx: NightContext): Promise<void> {
  if (ctx.self.seat === STORYTELLER_SEAT) return;
  await ctx.action.run('outsiders', async () => {
    const roles = new Set<string>();
    for (const player of ctx.players) {
      const identity = await ctx.registration.identity(player, 'role', 'firstNightInformation');
      if (identity.team === 'outsider') roles.add(identity.role);
    }
    const truth: GameInformation = { type: 'outsiderRoles', roles: [...roles] };
    if (!adjustableInformation(ctx)) { await learnInformation(ctx, truth); return; }
    const allowed = ctx.scriptRoles.filter(role => role.team === 'outsider').map(role => role.id);
    const schema = { parse(value: unknown): GameInformation {
      const answer = gameInformationSchema.parse(value);
      if (answer.type !== 'outsiderRoles' || answer.roles.length > ctx.players.length
        || new Set(answer.roles).size !== answer.roles.length || answer.roles.some(role => !allowed.includes(role))) {
        throw new Error('教父的假信息必须是当前剧本中不重复的外来者角色列表');
      }
      return answer;
    } };
    const answer = await ctx.storyteller.decide({
      type: 'freeform', prompt: '教父：请编辑要告知的外来者角色列表', schema,
      form: { type: 'roleListInformation', allowedRoleIds: allowed, minCount: 0, maxCount: Math.min(ctx.players.length, allowed.length), value: truth },
      reference: { reason: impaired(ctx) ? 'malady' : 'information', truth, ...informationOverride(ctx) },
    });
    await ctx.inform(schema.parse(answer));
    ctx.action.resolve({ outcome: impaired(ctx) ? 'ineffective' : 'effective', referenceMessage: truth });
  });
}

/** 事实来自规范死亡历史，因此中途获得教父也能回溯当天死亡。 */
export async function outsiderDiedToday(ctx: PluginContext): Promise<boolean> {
  const deaths = ctx.history.deaths.filter(death => death.day === ctx.clock.dayNumber && death.phase === 'day');
  for (const death of deaths) {
    const target = ctx.players.find(player => player.seat === death.seat);
    // 死亡后换角不能把过去的镇民变成外来者，或反过来抹掉外来者死亡。
    const team = target?.role === death.role
      ? (await ctx.registration.identity(target, 'role', 'selectedRole')).team
      : death.team;
    if (team === 'outsider') return true;
  }
  return false;
}

async function revenge(ctx: NightContext): Promise<void> {
  if (!ctx.ability.active) return;
  if ((ctx.state.godfather as GodfatherRecord | undefined)?.resolvedDay === ctx.clock.dayNumber) return;
  if (!await outsiderDiedToday(ctx)) return;
  await ctx.action.run('kill', async () => {
    await ctx.update(draft => { draft.state.godfather = { resolvedDay: ctx.clock.dayNumber } satisfies GodfatherRecord; });
    const target = await ctx.choose.player({ prompt: '教父：今天有外来者死亡，选择一名玩家，他死亡', candidates: ctx.players.map(playerRef) });
    await confirmAction(ctx, { action: 'kill', targets: [target.seat], impaired: impaired(ctx), ...await ctx.preview.death(target) });
    if (impaired(ctx) || !ctx.ability.active) {
      ctx.action.resolve({ outcome: 'ineffective', reason: 'impaired', targetSeat: target.seat });
      return;
    }
    const result = await ctx.kill(target);
    ctx.action.resolve({ outcome: result.actuallyDied.some(player => player.seat === target.seat) ? 'effective' : 'noChange', targetSeat: target.seat });
  });
}

/** 教父：首夜得知外来者角色；外来者在白天死亡时，当晚额外选择一人死亡。 */
export const godfather = defineCharacter('godfather', '教父', {
  team: 'minion', firstNightOrder: 86, order: 206,
  setup: characterSetupModifiers.godfather,
  hooks: {
    onNightSchedule: view => view.revived ? [{ order: 86, onRevival: 'immediate', action: learnOutsiders }] : [],
    onFirstNight: learnOutsiders,
    onNight: revenge,
    onAbilityLost: async ctx => { await ctx.update(draft => { delete draft.state.godfather; }); },
  },
});
