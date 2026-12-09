import type { PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { confirmAction, impaired } from '../ability/ability.js';
import { continuesAfterDeath } from '../ability/granted-lifecycle.js';
import { publicDeclarationStages } from '../ability/day-knowledge.js';
import { ALCHEMIST_GUESS_ROLES, alchemistCandidates, alchemistSetupCandidates, alchemistForcedChoiceKey, alchemistHasNoBorrowedAbility } from '../interactions/alchemist/ability-policy.js';

interface Formula { role: string; informed?: boolean; execution?: number; guessed?: number }
const record = (ctx: PluginContext) => ctx.state.alchemist as Formula | undefined;
async function prepare(ctx: PluginContext): Promise<void> {
  if (record(ctx)) return;
  const prepared = ctx.setup.choices.ability;
  // Composition-changing abilities must be selected before the initial bag is validated.
  const candidates = alchemistCandidates(ctx).filter(role => {
    const setup = ctx.character(role.id)?.setup;
    return prepared === role.id || ctx.clock.dayNumber > 0 || (!setup?.noStartingDemon && setup?.outsiderDelta === undefined);
  });
  if (!candidates.length) return;
  const chosen = prepared ? candidates.find(role => role.id === prepared)
    : await ctx.storyteller.decide({ type: 'chooseRole', prompt: '炼金术士：选择一个爪牙能力（允许已在场）', candidates: candidates.map(r => ({ ...r, name: r.id })) });
  if (!chosen) throw new Error('炼金术士：准备期能力不在合法候选中');
  await ctx.update(d => { d.state.alchemist = { role: chosen.id } satisfies Formula; });
  if (!alchemistHasNoBorrowedAbility(chosen.id)) await ctx.grantAbility!({ role: chosen.id, impairmentMode: 'owner', allowStorytellerOverrideChoice: true,
    persistAfterGranterDeath: true, persistAfterOwnerDeath: continuesAfterDeath(chosen.id) });
}

export const alchemist = defineCharacter('alchemist', '炼金术士', {
  team: 'townsfolk', firstNightOrder: 12,
  setup: {
    requirements: [{id: 'ability', kind: 'role', optional: true, prompt: '炼金术士能力（可选；无恶魔开局须先确定）',
      candidates: alchemistSetupCandidates}],
    dynamic: (view, choices) => {
      const setup = choices.ability ? view.registry.get(choices.ability)?.setup : undefined;
      return {
        ...(setup?.outsiderDelta !== undefined ? { outsiderDelta: setup.outsiderDelta } : {}),
        ...(setup?.noStartingDemon ? { noStartingDemon: true, ...(setup.deferDemonNeighbor ? { deferDemonNeighbor: true } : {}) } : {}),
      };
    },
  },
  dayAbilities: {
    declarations: ALCHEMIST_GUESS_ROLES.map(role => ({ id: `alchemist-${role}`, matches: claim => claim.type === 'custom' && claim.tag === `alchemist-${role}`,
      stages: publicDeclarationStages, quota: { key: 'custom' as const, limit: Number.MAX_SAFE_INTEGER } })),
    actual: (ctx, id) => {
      const r = record(ctx);
      return id.startsWith('alchemist-') ? { eligible: !!r && id === `alchemist-${r.role}` && r.execution !== undefined && r.guessed !== r.execution && ctx.self.alive,
        remaining: r?.execution !== undefined && r.guessed !== r.execution ? 1 : 0 } : undefined;
    },
  },
  hooks: {
    onSetup: prepare,
    onRevived: async ctx => {
      const root = ctx.ability.rootInstanceId ?? ctx.ability.instanceId;
      for (const gift of ctx.grantedAbilities?.filter(grant => grant.granter?.instanceId === root && (grant.sourceRole === ctx.ability.role || grant.sourceRole === undefined && grant.granter.role === ctx.ability.role)) ?? []) {
        await ctx.triggerAbility({seat: gift.seat, alive: true}, gift.role, {kind: 'reconcile', source: {seat: ctx.self.seat, alive: true}}, gift.id);
      }
    },
    onAbilityTriggered: async (ctx, event) => {
      const previous = record(ctx);
      if (event.kind !== 'refreshGift' || !previous || alchemistCandidates(ctx).some(role => role.id === previous.role)) return;
      const root = ctx.ability.rootInstanceId ?? ctx.ability.instanceId;
      const gifts = ctx.grantedAbilities?.filter(grant => grant.sourceRole === ctx.ability.role && grant.granter?.instanceId === root && grant.role === previous.role) ?? [];
      for (const gift of gifts) await ctx.revokeAbility!(gift.id);
      await ctx.update(draft => {delete draft.state.alchemist;});
      await prepare(ctx);
      const next = record(ctx);
      if (next) {await ctx.inform({type: 'roleInPlay', role: next.role}); await ctx.update(draft => {(draft.state.alchemist as Formula).informed = true;});}
    },
    onFirstNight: async ctx => {
      const prepared = record(ctx);
      await prepare(ctx);
      const r = record(ctx);
      if (!r || r.informed) return;
      if (prepared?.role === r.role) await confirmAction(ctx, { action: 'learnAbility', role: r.role });
      if (!ctx.ability.active || !ctx.self.alive || record(ctx)?.role !== r.role || record(ctx)?.informed) return;
      await ctx.inform({ type: 'roleInPlay', role: r.role });
      await ctx.update(d => { (d.state.alchemist as Formula).informed = true; });
    },
    onExecution: async ctx => {
      const r = record(ctx);
      if (ctx.self.alive && r && ALCHEMIST_GUESS_ROLES.includes(r.role)) await ctx.update(d => { (d.state.alchemist as Formula).execution = ctx.history.executions.length; });
    },
    onPublicClaim: async (ctx, event) => {
      const r = record(ctx);
      if (event.player.seat !== ctx.self.seat || !r || event.claim.type !== 'custom' || event.claim.tag !== `alchemist-${r.role}`
        || !ALCHEMIST_GUESS_ROLES.includes(r.role) || r.execution === undefined || r.guessed === r.execution || !ctx.self.alive) return;
      const target = ctx.players.find(p => p.seat === Number(event.claim.type === 'custom' ? event.claim.text : undefined) && p.alive);
      if (!target) return;
      await ctx.update(d => { (d.state.alchemist as Formula).guessed = r.execution; });
      if (!impaired(ctx) && target.role === r.role) await ctx.gameFlags.set(alchemistForcedChoiceKey, { target: target.seat, night: ctx.clock.dayNumber + 1 });
    },
    onAbilityLost: async (ctx, event) => { if (event.reason === 'roleChange') await ctx.update(d => { delete d.state.alchemist; }); },
  },
});
