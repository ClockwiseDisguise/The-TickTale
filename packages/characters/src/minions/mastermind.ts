import type { Alignment, DeathEvent, ExecutionEvent, GameVerdict, PluginContext, WinCheckEvent } from '@ticktale/core';
import { impaired } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';

interface MastermindRecord {
  readonly executionDay: number;
  readonly losingAlignment?: Alignment;
}

function record(ctx: PluginContext): MastermindRecord | undefined {
  return ctx.state.mastermind as MastermindRecord | undefined;
}

function enabled(ctx: PluginContext): boolean {
  return ctx.ability.active && !impaired(ctx);
}

async function clear(ctx: PluginContext): Promise<void> {
  if (!record(ctx)) return;
  await ctx.update(draft => { delete draft.state.mastermind; });
}

async function noticeDemonExecution(ctx: PluginContext, event: DeathEvent): Promise<void> {
  if (!enabled(ctx) || !event.tags.includes('execution')) return;
  const dead = ctx.demons().find(player => player.seat === event.player.seat);
  if (!dead || ctx.demons().some(player => (player.actualAlive ?? player.alive))) return;
  await ctx.update(draft => {
    draft.state.mastermind = { executionDay: ctx.clock.dayNumber } satisfies MastermindRecord;
  });
}

async function noticeExtraExecution(ctx: PluginContext, event: ExecutionEvent): Promise<void> {
  await ctx.interactions.onExecution(event);
  const current = record(ctx);
  if (!enabled(ctx) || !current || ctx.clock.phase !== 'day' || ctx.clock.dayNumber !== current.executionDay + 1) return;
  const executed = ctx.players.find(player => player.seat === event.player.seat);
  if (!executed) return;
  // 处决事件不要求目标死亡；阵营使用真相，不接受陌客/间谍的身份登记。
  await ctx.update(draft => {
    draft.state.mastermind = { ...current, losingAlignment: executed.alignment } satisfies MastermindRecord;
  });
}

async function mastermindVerdict(ctx: PluginContext, event: WinCheckEvent): Promise<GameVerdict | 'defer' | null> {
  const interaction = await ctx.interactions.winCondition(event);
  if (interaction) return interaction;
  if (!enabled(ctx)) return null;
  const current = record(ctx);
  if (!current) return null;
  // 红唇女郎等死亡反应可在本钩子记录候选之后接任恶魔；此时本来就不会结束。
  if (ctx.demons().some(player => (player.actualAlive ?? player.alive))) {
    await clear(ctx);
    return null;
  }
  if (current.losingAlignment) return {
    winner: current.losingAlignment === 'good' ? 'evil' : 'good',
    reason: 'mastermind-execution',
  };
  const extraDay = current.executionDay + 1;
  if (ctx.clock.dayNumber > extraDay || (ctx.clock.phase === 'day' && ctx.clock.dayNumber === extraDay && event.trigger === 'dusk')) {
    return { winner: 'good', reason: 'mastermind-no-execution' };
  }
  // 黎明检查发生于天数加一之前；夜晚沿用前一个白天的 dayNumber。
  return 'defer';
}

export const mastermind = defineCharacter('mastermind', '主谋', {
  team: 'minion',
  hooks: {
    onDeath: async (ctx,event) => {
      if (ctx.self.role === 'guhuoniao' && ctx.interactions.informationPrerequisite('guhuoniao.mastermind')) await noticeDemonExecution(ctx,event);
    },
    onOtherDeath: noticeDemonExecution,
    onExecution: noticeExtraExecution,
    onAbilityLost: clear,
    winClaim: async (ctx, event) => {
      const verdict = await mastermindVerdict(ctx, event);
      return verdict === 'defer' ? null : verdict;
    },
    winCondition: async (ctx, event) => {
      if (event.abilityClaim) return null;
      const verdict = await mastermindVerdict(ctx, event);
      return verdict === 'defer' ? verdict : null;
    },
  },
});
