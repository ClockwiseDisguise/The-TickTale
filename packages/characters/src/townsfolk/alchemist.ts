import type { DayDeclarationDefinition, PluginContext, PublicClaim } from '@ticktale/core';
import { characterName, defineCharacter } from '../define-character.js';
import { confirmAction, impaired } from '../ability/ability.js';
import { continuesAfterDeath } from '../ability/granted-lifecycle.js';
import { knowledgeWindow } from '../ability/day-knowledge.js';
import {
  ALCHEMIST_GUESS_ROLES, alchemistCandidates, alchemistForcedChoiceKey, alchemistHasNoBorrowedAbility,
  alchemistPreparationCandidates, alchemistSetupCandidates, changesInitialBag,
} from '../interactions/alchemist/ability-policy.js';

interface Formula { role: string; informed?: boolean; execution?: { day: number; index: number } }
const record = (ctx: PluginContext) => ctx.state.alchemist as Formula | undefined;
const guessTags = new Set(ALCHEMIST_GUESS_ROLES.map(role => `alchemist-${role}`));

function canGuess(ctx: PluginContext, id: string) {
  const formula = record(ctx);
  return !!formula?.execution && ctx.clock.phase === 'day' && formula.execution.day === ctx.clock.dayNumber
    && formula.execution.index === ctx.history.executions.length && id === `alchemist-${formula.role}`
    && ctx.ability.mode === 'actual' && ctx.ability.active && ctx.self.alive && ctx.self.actualAlive !== false;
}

function guessTarget(claim: PublicClaim) {
  return claim.type === 'custom' && typeof claim.text === 'string' && /^[1-9]\d*$/.test(claim.text) ? Number(claim.text) : undefined;
}

export function correctGuess(ctx: PluginContext, claim: PublicClaim, role: string) {
  const seat = guessTarget(claim);
  return ctx.players.find(player => player.seat === seat && player.alive && player.actualAlive !== false && player.role === role);
}

export function guessDeclaration(role: string, source = 'alchemist'): DayDeclarationDefinition {
  const id = `${source}-${role}`;
  return {
    id, matches: claim => claim.type === 'custom' && claim.tag === id,
    stages: ['complete'], quota: { key: source, limit: 1, scope: 'execution' },
    validate: (claim, exists, script) => {
      if (script && (!script.includes(source) || !script.includes(role))) throw new Error('本剧本没有这项猜测');
      const seat = guessTarget(claim);
      if (!seat || !exists(seat, 'living')) throw new Error('请选择一名存活玩家');
    },
    reviewEffect: (ctx, claim) => {
      const target = correctGuess(ctx, claim, role);
      if (!target) return;
      if (impaired(ctx)) {
        const state = ctx.self.status.poisoned ? '中毒' : ctx.self.status.drunk ? '醉酒' : '失去能力';
        return `${characterName(source)}已${state}，猜对也不会限制恶魔今晚的选择。`;
      }
      return `${target.seat} 号是${characterName(role)}，恶魔今晚必须选择这名玩家。`;
    },
    resultText: () => '猜测已公开。',
  };
}

async function closeGuess(ctx: PluginContext) {
  if (record(ctx)?.execution) await ctx.update(draft => { delete (draft.state.alchemist as Formula).execution; });
}
async function prepare(ctx: PluginContext): Promise<void> {
  if (record(ctx)) return;
  const prepared = ctx.setup.choices.ability;
  // Composition-changing abilities must be selected before the initial bag is validated.
  const candidates = alchemistCandidates(ctx).filter(role =>
    prepared === role.id || ctx.clock.dayNumber > 0 || !changesInitialBag(ctx.character(role.id)?.setup));
  if (!candidates.length) return;
  const chosen = prepared ? candidates.find(role => role.id === prepared)
    : await ctx.storyteller.decide({ type: 'chooseRole', prompt: '请为炼金术士选择一份配方，可选在场的爪牙。',
      candidates: candidates.map(r => ({ ...r, name: characterName(r.id) ?? r.id })) });
  if (!chosen) throw new Error('这份配方不可用，请为炼金术士重新选择。');
  await ctx.update(d => { d.state.alchemist = { role: chosen.id } satisfies Formula; });
  if (!alchemistHasNoBorrowedAbility(chosen.id)) await ctx.grantAbility!({ role: chosen.id, impairmentMode: 'owner', allowStorytellerOverrideChoice: true,
    persistAfterGranterDeath: true, persistAfterOwnerDeath: continuesAfterDeath(chosen.id) });
}

export const alchemist = defineCharacter('alchemist', '炼金术士', {
  team: 'townsfolk', firstNightOrder: 12,
  setup: {
    initialization: 'firstNight',
    requirements: [{id: 'ability', kind: 'role', optional: true, prompt: '仅需预选会改变开局配比的炼金术士配方，其他配方在首夜选择。',
      candidates: alchemistSetupCandidates, preparationCandidates: alchemistPreparationCandidates}],
    dynamic: (view, choices) => {
      const setup = choices.ability ? view.registry.get(choices.ability)?.setup : undefined;
      return {
        ...(setup?.outsiderDelta !== undefined ? { outsiderDelta: setup.outsiderDelta } : {}),
        ...(setup?.noStartingDemon ? { noStartingDemon: true, ...(setup.deferDemonNeighbor ? { deferDemonNeighbor: true } : {}) } : {}),
      };
    },
  },
  dayAbilities: {
    declarations: ALCHEMIST_GUESS_ROLES.map(role => guessDeclaration(role)),
    actual: (ctx, id) => {
      if (!id.startsWith('alchemist-')) return;
      const eligible = canGuess(ctx, id);
      return { eligible, remaining: eligible ? 1 : 0 };
    },
    project: view => {
      const { entries, identity } = knowledgeWindow(view);
      const receipt = entries.slice(identity + 1).findLast(({ event }) => event.type === 'information.received'
        && event.recipientSeat === view.seat && event.displayRole === 'alchemist' && event.actualMessage.type === 'roleInPlay');
      const message = receipt?.event.type === 'information.received' ? receipt.event.actualMessage : undefined;
      if (!receipt || message?.type !== 'roleInPlay' || !ALCHEMIST_GUESS_ROLES.includes(message.role)) return { abilities: [] };
      const execution = entries.findLast(entry => entry.day === view.day && entry.phase === 'day' && entry.event.type === 'execution.resolved');
      const used = execution && entries.some(({ seq, event }) => seq > execution.seq && event.type === 'public.claim'
        && event.seat === view.seat && event.claim.type === 'custom' && guessTags.has(event.claim.tag));
      return { abilities: [{ role: 'alchemist', guessRole: message.role, epoch: execution?.id ?? receipt.id,
        remaining: execution && !used && view.publiclyAlive !== false ? 1 : 0 }] };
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
      if (ctx.clock.phase !== 'day' || !ctx.self.alive || !r || !ALCHEMIST_GUESS_ROLES.includes(r.role)) return;
      const execution = { day: ctx.clock.dayNumber, index: ctx.history.executions.length };
      await ctx.update(d => { (d.state.alchemist as Formula).execution = execution; });
    },
    onDusk: closeGuess,
    onDawn: async ctx => {
      await closeGuess(ctx);
      const forced = ctx.gameFlags.get(alchemistForcedChoiceKey) as { night: number } | undefined;
      if (forced && forced.night <= ctx.clock.dayNumber) await ctx.gameFlags.set(alchemistForcedChoiceKey, null);
    },
    onPublicClaim: async (ctx, event) => {
      if (event.player.seat !== ctx.self.seat || event.claim.type !== 'custom' || !guessTags.has(event.claim.tag) || !canGuess(ctx, event.claim.tag)) return;
      const role = record(ctx)!.role;
      const target = correctGuess(ctx, event.claim, role);
      await closeGuess(ctx);
      if (target && !impaired(ctx)) await ctx.gameFlags.set(alchemistForcedChoiceKey, { role, target: target.seat, night: ctx.clock.nightNumber });
    },
    onAbilityLost: async (ctx, event) => {
      if (event.reason === 'roleChange') await ctx.update(d => { delete d.state.alchemist; });
      else await closeGuess(ctx);
    },
  },
});
