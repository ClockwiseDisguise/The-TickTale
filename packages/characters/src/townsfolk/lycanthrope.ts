import { defineCharacter } from '../define-character.js';
import type { NightContext, PluginContext } from '@ticktale/core';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
interface Record { fauxPaw: number; killNight?: number }
const record = (ctx: PluginContext) => ctx.state.lycanthrope as Record | undefined;
async function setup(ctx: PluginContext): Promise<void> {
  if (record(ctx)) return;
  const candidates = ctx.players.filter(p => p.alignment === 'good');
  if (!candidates.length) return;
  await ctx.action.run('setup', async () => {
    const [target] = await ctx.storyteller.decide({ type: 'choosePlayer', prompt: '半兽人：指定一名善良玩家，对外登记为邪恶（Faux Paw）', candidates: candidates.map(playerRef), count: { min: 1, max: 1 } });
    if (target) await ctx.update(d => { d.state.lycanthrope = { fauxPaw: target.seat } satisfies Record; });
  });
}
async function act(ctx: NightContext): Promise<void> {
  await setup(ctx);
  if (!ctx.self.alive || !ctx.ability.active) return;
  await ctx.action.run('kill', async () => {
    const target = await ctx.choose.player({ prompt: '半兽人：选择一名存活玩家，若为善良则死亡并阻止恶魔当夜击杀', candidates: ctx.players.filter(p => p.alive || p.actualAlive).map(playerRef) });
    // Registration happens after confirmation. There is no death attempt to preview yet.
    await confirmAction(ctx, { action: 'kill', targets: [target.seat], requiresGoodRegistration: true, impaired: impaired(ctx) });
    if (impaired(ctx) || !ctx.ability.active || !ctx.self.alive) return;
    const identity = await ctx.registration.identity(target, 'alignment', 'selectedRole');
    if (identity.alignment !== 'good') return;
    const result = await ctx.kill(target);
    if (result.actuallyDied.some(p => p.seat === target.seat)) await ctx.update(d => { (d.state.lycanthrope as Record).killNight = ctx.clock.nightNumber; });
  });
}
export const lycanthrope = defineCharacter('lycanthrope', '半兽人', { team: 'townsfolk', order: 148,
  hooks: { onSetup: setup, onNight: act,
    onAbilityLost: async (ctx, event) => { if (event.reason === 'roleChange') await ctx.update(d => { delete d.state.lycanthrope; }); },
    passive: {
      externalIdentityRegistration: (ctx, target, event, current) => ctx.ability.active && ctx.self.alive && !impaired(ctx) && event.reading === 'alignment'
        && target.seat === record(ctx)?.fauxPaw ? { ...current, alignment: 'evil' } : current,
      suppressDeath: (ctx, intent, phase) => ctx.ability.active && ctx.self.alive && !impaired(ctx) && phase === 'night'
        && intent.tags.includes('demon-ability') && record(ctx)?.killNight === ctx.clock.nightNumber,
    },
  } });
