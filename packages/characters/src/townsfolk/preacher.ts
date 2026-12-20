import { defineCharacter } from '../define-character.js';
import type { NightContext, PluginContext } from '@ticktale/core';
import { confirmAction, originalChoice, impaired, playerRef } from '../ability/ability.js';
import { booleanRuling } from '../ability/storyteller-questions.js';

interface Target { seat: number; role: string }
const targets = (ctx: PluginContext) => ctx.state.preached as Target[] | undefined ?? [];
async function act(ctx: NightContext): Promise<void> {
  if (!ctx.self.alive || !ctx.ability.active) return;
  await ctx.action.run('preach', async () => {
    const target = await ctx.choose.player({ prompt: '传教士：选择一名玩家，若为爪牙则失去能力并获知', candidates: ctx.players.map(playerRef) });
    await confirmAction(ctx, { action: 'preach', targets: [target.seat], impaired: impaired(ctx) });
    if (impaired(ctx) || !ctx.ability.active || !ctx.self.alive) return;
    const identity = await ctx.registration.identity(target, 'team', 'selectedRole');
    if (identity.role === 'legion' && ctx.interactions.informationPrerequisite('preacher.legion') === true) {
      const reveal = await ctx.storyteller.decide(booleanRuling(
        `要告诉${ctx.self.seat}号传教士，所选的${target.seat}号是军团吗？`, '告知', '不告知'));
      if (reveal) await ctx.inform({ type: 'playerRole', player: { seat: originalChoice(ctx, target).seat }, role: 'legion' });
      return;
    }
    if (identity.team !== 'minion') return;
    const current = ctx.players.find(p => p.seat === target.seat)!;
    await ctx.silenceAbility(target);
    await ctx.update(d => { d.state.preached = [...targets(ctx).filter(p => p.seat !== target.seat), { seat: target.seat, role: current.role }]; });
    await ctx.informAbilityPlayer(target, { type: 'preacherChosen' });
  });
}
export const preacher = defineCharacter('preacher', '传教士', { team: 'townsfolk', firstNightOrder: 46, order: 46,
  hooks: { onFirstNight: act, onNight: act,
    onRoleChanged: async (ctx, event) => {
      if (!targets(ctx).some(p => p.seat === event.player.seat)) return;
      await ctx.releaseSilencedAbilities();
      for (const chosen of targets(ctx)) {
        const current = ctx.players.find(p => p.seat === chosen.seat);
        if (current && (current.role === chosen.role || current.team === 'minion')) await ctx.silenceAbility(current);
      }
    },
    onAbilityLost: async ctx => { await ctx.releaseSilencedAbilities(); await ctx.update(d => { delete d.state.preached; }); },
  } });
