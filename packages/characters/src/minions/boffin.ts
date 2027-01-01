import type { AbilityInstanceId, PluginContext } from '@ticktale/core';
import { characterName, defineCharacter } from '../define-character.js';
import { continuesAfterDeath } from '../ability/granted-lifecycle.js';
import { confirmAction } from '../ability/ability.js';
import { boffinGoodCandidates, boffinMayKnowGift } from '../interactions/boffin/ability-policy.js';

interface Gift { id: AbilityInstanceId; seat: number; role: string; informed?: boolean }
const record = (ctx: PluginContext) => ctx.state.boffin as Gift | undefined;

async function informGift(ctx: PluginContext, review = false): Promise<void> {
  const gift = record(ctx);
  if (!gift || gift.informed) return;
  if (review) await confirmAction(ctx, { action: 'grantAbility', targets: [gift.seat], role: gift.role });
  if (!ctx.ability.active || record(ctx)?.id !== gift.id || record(ctx)?.informed) return;
  if (boffinMayKnowGift(ctx)) await ctx.inform({ type: 'abilityGrant', role: gift.role, direction: 'given' });
  const demon = ctx.players.find(p => p.seat === gift.seat);
  if (demon) await ctx.informPlayer(demon, { type: 'abilityGrant', role: gift.role, direction: 'received' });
  await ctx.update(d => { (d.state.boffin as Gift).informed = true; });
}

async function synchronize(ctx: PluginContext, notify: boolean): Promise<void> {
  if (!ctx.ability.active) return;
  const previous = record(ctx);
  const current = ctx.players.find(p => p.seat === previous?.seat);
  if (current?.alive && ctx.demons().some(demon => demon.seat === current.seat) && ctx.grantedAbilities?.some(g => g.id === previous?.id)) return;
  // A dead Demon keeps only abilities whose text explicitly continues after death.
  if (previous && (current?.alive || !continuesAfterDeath(previous.role))) await ctx.revokeAbility!(previous.id, 'roleChange');
  const demons = ctx.demons().filter(p => p.alive);
  if (!demons.length) { await ctx.update(d => { delete d.state.boffin; }); return; }
  const candidates = boffinGoodCandidates(ctx).map(role => ({ ...role, name: characterName(role.id) ?? role.id }));
  if (!candidates.length) return;
  const pair = demons.length > 1 ? await ctx.storyteller.decide({
    type: 'freeform', prompt: '请选择一名恶魔和要授予的善良角色能力。',
    form: { type: 'playerRole', candidates: demons, roles: candidates },
    schema: { parse(value: unknown) {
      if (!value || typeof value !== 'object' || !('seats' in value) || !Array.isArray(value.seats)
        || value.seats.length !== 1 || !demons.map(p => p.seat).includes(value.seats[0])
        || !('role' in value) || typeof value.role !== 'string' || !candidates.some(r => r.id === value.role))
        throw new Error('请选择一名存活的恶魔和一个可授予的角色。');
      return { seat: value.seats[0] as number, role: value.role };
    } },
  }) : undefined;
  const target = pair ? demons.find(p => p.seat === pair.seat)! : demons[0]!;
  const chosen = pair ? candidates.find(role => role.id === pair.role)!
    : await ctx.storyteller.decide({ type: 'chooseRole', prompt: '请选择要授予恶魔的善良角色能力。', candidates });
  if (!ctx.ability.active || !ctx.demons().some(p => p.seat === target.seat && p.alive)
    || !boffinGoodCandidates(ctx).some(role => role.id === chosen.id)) return;
  const grant = await ctx.grantAbility!({ seat: target.seat, role: chosen.id, impairmentMode: 'granter', persistAfterOwnerDeath: continuesAfterDeath(chosen.id) });
  await ctx.update(d => { d.state.boffin = { id: grant.id, seat: target.seat, role: chosen.id } satisfies Gift; });
  if (notify) await informGift(ctx);
}

export const boffin = defineCharacter('boffin', '科学怪人', {
  team: 'minion', firstNightOrder: 6,
  setup: { initialization: 'firstNight' },
  hooks: {
    onSetup: ctx => synchronize(ctx, false),
    onAbilityTriggered: async (ctx,event) => {
      const previous = record(ctx);
      if (event.kind !== 'exchangeGift' || typeof event.data !== 'string' || previous?.role !== 'limao' || previous.seat !== event.source.seat) return;
      const grant = await ctx.grantAbility!({seat:previous.seat,role:event.data,impairmentMode:'granter',persistAfterOwnerDeath:continuesAfterDeath(event.data)});
      await ctx.update(d => { d.state.boffin = {id:grant.id,seat:previous.seat,role:grant.role} satisfies Gift; });
      await ctx.revokeAbility!(previous.id);
      await informGift(ctx);
    },
    onFirstNight: async ctx => { const previous = record(ctx); await synchronize(ctx, false); await informGift(ctx, !!previous && previous.id === record(ctx)?.id); },
    onRoleChanged: ctx => synchronize(ctx, true),
    onOtherDeath: ctx => synchronize(ctx, true),
    onAbilityLost: async (ctx, event) => {
      // 亡骨魔的保留结束时不会再次触发科学怪人的死亡结算。
      const gift = record(ctx);
      if (gift) await ctx.revokeAbility!(gift.id, event.reason);
      await ctx.update(d => { delete d.state.boffin; });
    },
  },
});
