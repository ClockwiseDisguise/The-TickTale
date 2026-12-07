import type { PluginContext } from '@ticktale/core';
import { impaired } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';

interface PrincessRecord {
  readonly firstDay: number;
  readonly nominees: readonly number[];
  readonly executed?: true;
}

const record = (ctx: PluginContext) => ctx.state.princess as PrincessRecord | undefined;

/** 提名与处决只记事实；醉毒、能力归属和是否仍有效在恶魔实际致死时判断。 */
export const princess = defineCharacter('princess', '公主', {
  team: 'townsfolk',
  hooks: {
    onSetup: async ctx => {
      if (record(ctx)) return;
      await ctx.update(draft => {
        draft.state.princess = {
          firstDay: ctx.clock.dayNumber + (ctx.clock.phase === 'night' ? 1 : 0), nominees: [],
        } satisfies PrincessRecord;
      });
    },
    onNomination: async (ctx, event) => {
      const current = record(ctx);
      if (!current || ctx.clock.phase !== 'day' || current.firstDay !== ctx.clock.dayNumber
        || event.nominator.seat !== ctx.self.seat || event.nominee.seat === ctx.self.seat) return;
      await ctx.update(draft => {
        draft.state.princess = { ...current, nominees: [...new Set([...current.nominees, event.nominee.seat])] } satisfies PrincessRecord;
      });
    },
    onExecutionCommitted: async (ctx, event) => {
      const current = record(ctx);
      if (!current || ctx.clock.phase !== 'day' || current.firstDay !== ctx.clock.dayNumber
        || event.nominator?.seat !== ctx.self.seat || event.player.seat === ctx.self.seat
        || !current.nominees.includes(event.player.seat)) return;
      await ctx.update(draft => {
        draft.state.princess = { ...current, executed: true } satisfies PrincessRecord;
      });
    },
    onAbilityLost: async (ctx, event) => {
      // 死亡与复活不创建新的首日；换角才结束当前能力实例。
      if (event.reason === 'roleChange') await ctx.update(draft => { delete draft.state.princess; });
    },
    passive: {
      suppressDeath: (ctx, intent, phase) => {
        const current = record(ctx);
        return phase === 'night' && ctx.clock.phase === 'night' && ctx.ability.active && !impaired(ctx)
          && current?.firstDay === ctx.clock.dayNumber && current.executed === true
          && intent.tags.includes('demon-ability');
      },
    },
  },
});
