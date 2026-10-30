import type { MaladyLayer, NightContext, PluginContext, PlayerRef } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';

interface PoisonRecord {
  readonly target: PlayerRef;
  readonly layer: MaladyLayer;
}

/** 目标与层 handle 一起记在按座位的插件状态里，解除全靠这份记录。 */
function poisonRecord(ctx: PluginContext): PoisonRecord | undefined {
  return ctx.state.poison as PoisonRecord | undefined;
}

/**
 * 摘掉上一次的毒。`onDusk` 与 `onAbilityLost` 共用，要求幂等：
 * 层已经不在（重复解除、被净化）时 `releaseMalady` 本身就当没动。
 */
async function releasePoison(ctx: PluginContext): Promise<void> {
  const record = poisonRecord(ctx);
  if (!record) return;
  delete ctx.state.poison;
  await ctx.releaseMalady(record.target, record.layer);
}

/**
 * 每个夜晚（含首夜）选一名玩家下毒：他在当晚和明天白天中毒。
 *
 * 目标可以是任何人，死人也算 —— 角色文本不做存活限制。时效不归 core 管：
 * 这层毒活到下一次入夜，由本插件在 `onDusk` 摘掉；能力失效（死亡或换角色）
 * 时在 `onAbilityLost` 里收尾。按 core 的清理契约，投毒者一死，这层毒就
 * 立即结束，不会带着"施加者已死"继续生效到明天白天。
 */
async function poison(ctx: NightContext): Promise<void> {
  const target = await ctx.choose.player({
    prompt: '投毒者：选择一名玩家，他在今晚和明天白天中毒',
    candidates: ctx.players,
  });
  const layer = await ctx.applyMalady(target);
  ctx.state.poison = { target, layer } satisfies PoisonRecord;
}

export const poisoner = defineCharacter('poisoner', '投毒者', {
  team: 'minion',
  firstNightOrder: 58,
  order: 58,
  hooks: {
    onFirstNight: poison,
    onNight: poison,
    onDusk: async (ctx) => {
      await releasePoison(ctx);
    },
    onAbilityLost: async (ctx) => {
      await releasePoison(ctx);
    },
  },
});
