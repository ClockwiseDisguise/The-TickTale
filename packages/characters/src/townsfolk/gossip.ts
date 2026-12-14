import type { NightContext, PluginContext, PublicClaimEvent } from '@ticktale/core';
import { impaired, playerRef } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';
import { actualDayUse, publicDeclarationStages } from '../ability/day-knowledge.js';

interface GossipRecord {
  readonly day: number;
  readonly text: string;
  readonly correct?: boolean;
  readonly resolved?: true;
}

const truthSchema = { parse(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error('造谣者声明裁定必须为 true 或 false');
  return value;
} };

function record(ctx: PluginContext): GossipRecord | undefined {
  const current = ctx.state.gossip as GossipRecord | undefined;
  return current?.day === ctx.clock.dayNumber ? current : undefined;
}

function statementText(claim: { readonly type: string; readonly text?: string; readonly tag?: string }): string | undefined {
  if (claim.type !== 'statement' && !(claim.type === 'custom' && claim.tag === 'gossip')) return;
  return claim.text?.trim() || undefined;
}

function firstStatement(ctx: PluginContext): string | undefined {
  const found = ctx.history.claims.find(event => event.day === ctx.clock.dayNumber && event.phase === 'day'
    && event.seat === ctx.self.seat && !!statementText(event.claim));
  return found ? statementText(found.claim) : undefined;
}

async function adjudicate(ctx: PluginContext, text: string, statementTruth?: boolean): Promise<GossipRecord> {
  const correct = statementTruth ?? await ctx.storyteller.decide({
    type: 'freeform', prompt: `造谣者：请裁定这条正式公开声明是否正确：${text}`,
    schema: truthSchema, form: { type: 'booleanRuling', yesLabel: '正确', noLabel: '错误' }, reference: { statement: text },
  });
  const current = { day: ctx.clock.dayNumber, text, correct };
  await ctx.update(draft => { draft.state.gossip = current; });
  return current;
}

/** 回溯能力：白天醉毒不妨碍记下声明，只在夜晚死亡时检查能力。 */
async function acceptStatement(ctx: PluginContext, event: PublicClaimEvent): Promise<void> {
  if (event.player.seat !== ctx.self.seat || !ctx.self.alive || ctx.clock.phase !== 'day') return;
  const text = statementText(event.claim);
  if (!text) return;
  if (record(ctx)) return;
  await ctx.action.run('statement', async () => {
    const statement = firstStatement(ctx) ?? text;
    await adjudicate(ctx, statement, statement === text ? event.statementTruth : undefined);
  });
}

async function resolveStatement(ctx: NightContext): Promise<void> {
  if (!ctx.self.alive || (ctx.ability.mode === 'actual' && !Boolean(ctx.ability.active ?? true))) return;
  let current = record(ctx);
  if (current?.resolved) return;
  const text = current?.text ?? firstStatement(ctx);
  if (!text) return;
  await ctx.action.run('death', async () => {
    // 即使夜晚失效也消耗当天声明，不把刀留给下一晚。
    if (!impaired(ctx) && current?.correct === undefined) current = await adjudicate(ctx, text);
    await ctx.update(draft => { draft.state.gossip = { ...current, day: ctx.clock.dayNumber, text, resolved: true }; });
    if (impaired(ctx) || !current?.correct) return;
    const [target] = await ctx.storyteller.decide({
      type: 'choosePlayer', prompt: '造谣者：声明正确，请选择一名玩家死亡（建议选择能够死亡的玩家）',
      candidates: ctx.players.map(playerRef), count: { min: 1, max: 1 },
    });
    if (!target || impaired(ctx) || !ctx.self.alive || !Boolean(ctx.ability.active ?? true)) return;
    const result = await ctx.kill(target);
    ctx.action.resolve({ outcome: result.actuallyDied.some(player => player.seat === target.seat) ? 'effective' : 'noChange', targetSeat: target.seat });
  });
}

/** 造谣者：每天一次正式声明，正确时由说书人在当晚选择一人普通死亡。 */
export const gossip = defineCharacter('gossip', '造谣者', {
  team: 'townsfolk', order: 214,
  dayAbilities: {
    declarations: [{ id: 'gossip', statementRuling: true, matches: claim => claim.type === 'statement' || claim.type === 'custom' && claim.tag === 'gossip',
      stages: publicDeclarationStages, quota: { key: 'gossip', limit: 1 } }],
    actual: (ctx, id) => id === 'gossip' ? actualDayUse(ctx, firstStatement(ctx) ? 0 : 1) : undefined,
  },
  hooks: {
    onNight: resolveStatement,
    onPublicClaim: acceptStatement,
    onAbilityLost: async ctx => { await ctx.update(draft => { delete draft.state.gossip; }); },
  },
});
