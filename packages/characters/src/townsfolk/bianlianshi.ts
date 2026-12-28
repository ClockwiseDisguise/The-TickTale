import type { PluginContext } from '@ticktale/core';
import { characterName, defineCharacter } from '../define-character.js';
import { impaired } from '../ability/ability.js';
import { knowledgeWindow } from '../ability/day-knowledge.js';
import { booleanRuling } from '../ability/storyteller-questions.js';
import { continuesAfterDeath } from '../ability/granted-lifecycle.js';
import { comesFromGrantedRole } from '../interactions/granted-source.js';

const used = (ctx: PluginContext) => (ctx.state.faces as readonly string[] | undefined) ?? [];

async function grant(ctx: PluginContext, role: string, expires: number) {
  if (used(ctx).includes(role) || !ctx.self.alive || impaired(ctx) || !ctx.ability.active) return;
  const ability = await ctx.grantAbility!({ role, impairmentMode: 'owner', hiddenFromOwner: true,
    persistAfterOwnerDeath: continuesAfterDeath(role) });
  await ctx.update(d => {
    d.state.faces = [...used(ctx), role];
    d.state.face = { id: ability.id, expires };
  });
  await ctx.informPlayer(ctx.self, { type: 'abilityGrant', role, direction: 'received' });
}

export const bianlianshi = defineCharacter('bianlianshi', '变脸师', {
  team: 'townsfolk',
  dayAbilities: {
    project: view => {
      const { entries, since } = knowledgeWindow(view);
      const origin = since.findLast(e => e.event.type === 'information.received' && e.event.recipientSeat === view.seat
        && e.event.actualMessage.type === 'abilityGrant' && e.event.actualMessage.direction === 'received'
        && e.day + Number(e.phase === 'night') === view.day);
      if (origin?.event.type !== 'information.received' || origin.event.actualMessage.type !== 'abilityGrant') return { abilities: [] };
      return view.project({ origin, entries, role: origin.event.actualMessage.role });
    },
  },
  hooks: {
    onMadness: async (ctx, event) => {
      if (ctx.clock.phase !== 'day' || event.player.seat !== ctx.self.seat || !ctx.self.alive
          || ctx.state.faceDay === ctx.clock.dayNumber || impaired(ctx)) return;
      const candidates = ctx.scriptRoles.filter(r => (r.team === 'townsfolk' || r.team === 'outsider')
        && r.id !== 'bianlianshi' && !comesFromGrantedRole(ctx, r.id) && !used(ctx).includes(r.id) && !ctx.character(r.id)?.setup?.virtual)
        .map(r => ({ ...r, name: characterName(r.id) ?? r.id }));
      if (!candidates.length) return;
      if (!await ctx.storyteller.decide(booleanRuling(ctx.self.seat + ' 号变脸师今天的表现是否足以获得能力？',
        '授予', '放弃', { evidence: event.evidence, candidates: candidates.map(r => r.id) }))) return;
      const chosen = candidates.length === 1 ? candidates[0]! : await ctx.storyteller.decide({ type: 'chooseRole', candidates,
        prompt: ctx.self.seat + ' 号变脸师今天努力证明了哪个善良角色？今日证据：' + event.evidence });
      const immediate = chosen.id === 'juggler';
      await ctx.update(d => {
        d.state.faceDay = ctx.clock.dayNumber;
        if (!immediate) d.state.pendingFace = chosen.id;
      });
      if (immediate) await grant(ctx, chosen.id, ctx.clock.dayNumber + 1);
    },
    onNightSchedule: view => typeof view.state.pendingFace === 'string' ? [{ order: 1, action: async ctx => {
      const role = ctx.state.pendingFace;
      await ctx.update(d => { delete d.state.pendingFace; });
      if (typeof role === 'string' && ctx.state.faceDay === ctx.clock.dayNumber) await grant(ctx, role, ctx.nightNumber);
    } }] : [],
    onDusk: async ctx => {
      const face = ctx.state.face as {id: string; expires: number} | undefined;
      if (!face || face.expires > ctx.clock.dayNumber) return;
      const grant = ctx.grantedAbilities?.find(g => g.id === face.id);
      if (grant) await ctx.revokeAbility!(grant.id);
      await ctx.update(d => { delete d.state.face; });
    },
    onAbilityLost: async ctx => {
      await ctx.update(d => { delete d.state.pendingFace; delete d.state.face; });
    },
  },
});
