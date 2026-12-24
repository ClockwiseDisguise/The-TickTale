import type { Alignment, PluginContext } from '@ticktale/core';
import { impaired } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';

interface GoblinRecord {
  readonly day: number;
  readonly nominated: boolean;
  readonly claimed?: true;
  readonly winner?: Alignment;
  readonly resolvedExecution?: number;
  readonly committedExecution?: number;
}

function record(ctx: PluginContext): GoblinRecord | undefined {
  const current = ctx.state.goblin as GoblinRecord | undefined;
  return current?.day === ctx.clock.dayNumber ? current : undefined;
}

async function clear(ctx: PluginContext): Promise<void> {
  await ctx.update(draft => { delete draft.state.goblin; });
}

async function resolve(ctx: PluginContext, execution: number): Promise<void> {
  const current = record(ctx);
  if (!current?.claimed || impaired(ctx) || ctx.clock.phase !== 'day') return;
  await ctx.update(draft => {
    draft.state.goblin = { ...current, winner: ctx.self.alignment, resolvedExecution: execution } satisfies GoblinRecord;
  });
}

/** 声明只记录公开事实；能力是否有效在当天实际处决时判断。 */
export const goblin = defineCharacter('goblin', '哥布林', {
  team: 'minion',
  dayAbilities: {
    actual: (ctx, id) => id === 'goblin' ? { eligible: !!record(ctx)?.nominated, remaining: 1 } : undefined,
    declarations: [{
      id: 'goblin', matches: claim => claim.type === 'custom' && claim.tag === 'goblin',
      stages: ['debate'], interrupts: ['debate'], nomination: 'nominee', allowDead: true,
      quota: { key: 'goblin', limit: Number.MAX_SAFE_INTEGER },
    }],
  },
  hooks: {
    onExecutionCommitted: async (ctx,event) => {
      if (event.player.seat !== ctx.self.seat) return;
      const current=record(ctx);
      if (!current) return;
      const execution=ctx.history.executions.length+1;
      const effective=ctx.clock.phase === 'day' && ctx.ability.active && !impaired(ctx) && current.claimed;
      await ctx.update(draft=>{
        const {winner:_winner,resolvedExecution:_resolved,...rest}=current;
        draft.state.goblin={...rest,committedExecution:execution,
          ...(effective?{winner:ctx.self.alignment,resolvedExecution:execution}:{})} satisfies GoblinRecord;
      });
    },
    onNomination: async (ctx, event) => {
      const current = record(ctx);
      const nominated = event.nominee.seat === ctx.self.seat;
      await ctx.update(draft => {
        // 再次被提名要重新声明；其他人的后续提名不抹掉本人的当日声明。
        draft.state.goblin = { ...(nominated ? {} : current), day: ctx.clock.dayNumber, nominated } satisfies GoblinRecord;
      });
    },
    onPublicClaim: async (ctx, event) => {
      const current = record(ctx);
      if (event.player.seat !== ctx.self.seat || event.claim.type !== 'custom' || event.claim.tag !== 'goblin'
        || ctx.clock.phase !== 'day' || !current?.nominated) return;
      await ctx.update(draft => { draft.state.goblin = { ...current, claimed: true } satisfies GoblinRecord; });
    },
    onVoteResult: async (ctx, event) => {
      const current = record(ctx);
      if (!current || event.nominee.seat !== ctx.self.seat) return;
      await ctx.update(draft => { draft.state.goblin = { ...current, nominated: false } satisfies GoblinRecord; });
    },
    onDeath: async (ctx, event) => {
      if (record(ctx)?.committedExecution === ctx.history.executions.length+1) return;
      if (event.tags.includes('execution')) {
        // 真实处决先跑死亡管道，死者不会收到随后普通的 execution 事件。
        await resolve(ctx, ctx.history.executions.length + 1);
      } else if (!ctx.ability.active) {
        await clear(ctx);
      }
    },
    onExecution: async (ctx, event) => {
      const current = record(ctx);
      if (!current) return;
      if (current.committedExecution === ctx.history.executions.length) return;
      // 本次处决死亡已经记下的结果先于死后保留资格的变化，不能覆盖。
      if (event.player.seat === ctx.self.seat && current.winner
        && current.resolvedExecution === ctx.history.executions.length) return;
      await ctx.update(draft => {
        const state = draft.state.goblin as GoblinRecord & { winner?: Alignment; resolvedExecution?: number };
        delete state.winner;
        delete state.resolvedExecution;
      });
      // 处决未死、或亡骨魔保留能力的死者，都在此按执行时能力状态判断。
      if (event.player.seat === ctx.self.seat && ctx.ability.active) await resolve(ctx, ctx.history.executions.length);
    },
    onAbilityLost: async (ctx, event) => {
      if (event.reason === 'roleChange' || !record(ctx)?.winner) await clear(ctx);
    },
    onRevived: clear,
    winClaim: (ctx, event) => {
      const current = record(ctx);
      // winner 已在处决生效时锁定；死亡后施加的醉毒不能撤销已经成立的结果。
      if (event.trigger !== 'execution' || ctx.ability.mode === 'simulated' || !current?.winner
        || current.resolvedExecution !== ctx.history.executions.length) return null;
      // 照看小怪宝的哥布林死后若已无存活恶魔，宣称不能覆盖善良胜利。
      if (current.winner === 'evil' && event.current?.reason === 'all-demons-dead'
        && ctx.demonHolder()?.seat === ctx.self.seat) return null;
      return { winner: current.winner, reason: 'goblin-executed' };
    },
  },
});
