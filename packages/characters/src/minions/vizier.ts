import { defineCharacter } from '../define-character.js';
import { STORYTELLER_SEAT, type PluginContext } from '@ticktale/core';
import { impaired } from '../ability/ability.js';
import { hasGoodVoter } from '../ability/good-voter.js';
const executionProtected = (ctx: PluginContext, intent: {readonly tags: readonly string[]}) =>
  !intent.tags.includes('execution') || ctx.interactions.informationPrerequisite('executionProtection') !== false;

async function announce(ctx: PluginContext): Promise<void> {
  if (ctx.self.seat < 1 || !ctx.ability.active || !ctx.self.alive || impaired(ctx) || ctx.state.vizierAnnounced === true) return;
  if (!ctx.interactions.allowsAnnouncement('identity')) return;
  await ctx.update(draft => { draft.state.vizierAnnounced = true; });
  await ctx.announce(`${ctx.self.seat}号是维齐尔。`);
}
export const vizier = defineCharacter('vizier', '维齐尔', {
  team: 'minion',
  hooks: {
    onSetup: async ctx => { if (ctx.clock.phase === 'day') await announce(ctx); },
    onDawn: announce,
    onStatusChanged: async (ctx, event) => {
      if (event.player.seat !== ctx.self.seat || !ctx.self.alive || ctx.ability.mode !== 'actual') return;
      const active = ctx.ability.active && !impaired(ctx);
      // Only close an announced loss. Ordinary drunkenness and poison stay private.
      if (active ? ctx.state.vizierKnownActive !== false
        : ctx.state.vizierKnownActive === false || !ctx.interactions.persistentProtection()) return;
      await ctx.update(draft => { draft.state.vizierKnownActive = active; });
      await ctx.inform({ type: 'abilityState', active });
    },
    onAbilityLost: async (ctx, event) => { if (event.reason === 'roleChange') await ctx.update(draft => {
      delete draft.state.vizierAnnounced;
      delete draft.state.vizierKnownActive;
    }); },
    onPostVote: async (ctx, event) => {
      if (event.nominee.seat === STORYTELLER_SEAT || !ctx.ability.active || !ctx.self.alive || impaired(ctx)) return;
      if (!ctx.interactions.allowsImmediateExecution(event)) return;
      if (!await hasGoodVoter(ctx, event.rawBallots)) return;
      return ctx.action.run('immediateExecution', async () => {
        const selected = await ctx.choose.player({ prompt: '维齐尔：是否立即处决刚被提名的玩家？可放弃', candidates: [event.nominee], optional: true });
        if (selected && ctx.ability.active && !impaired(ctx) && ctx.interactions.allowsImmediateExecution(event)) {
          await ctx.interactions.onTargetsChosen([selected]);
          return { immediateExecution: selected };
        }
      });
    },
    passive: {
      deathImmunity: (ctx, intent, phase) => phase === 'day' && intent.target.seat === ctx.self.seat && ctx.self.alive && executionProtected(ctx, intent) && ctx.ability.active && !impaired(ctx),
      persistentDeathImmunity: (ctx, intent, phase) => phase === 'day' && intent.target.seat === ctx.self.seat && ctx.self.alive && executionProtected(ctx, intent) && ctx.interactions.persistentProtection(),
      deathPreview: (ctx, intent, phase) => phase === 'day' && intent.target.seat === ctx.self.seat && ctx.self.alive && executionProtected(ctx, intent) && (ctx.ability.active && !impaired(ctx) || ctx.interactions.persistentProtection()),
    },
  },
});
