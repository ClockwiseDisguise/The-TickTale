import { defineCharacter } from '../define-character.js';
import { characterSetupModifiers } from '../setup-modifiers.js';
/**
* 男爵：会有额外的外来者在场。[+2 外来者]
*
* 没有运行时能力，只在准备期通过 `setup.outsiderDelta` 调整配比；真正的
* 校验与座位分配由 core 的准备期规则完成。
*/
export const baron = defineCharacter('baron', '男爵', {
  team: 'minion',
  setup: characterSetupModifiers.baron,
  hooks: {
    onSetup: async (ctx) => {
      if (ctx.clock.dayNumber > 0 || ctx.state.baronSetupApplied)
        return;
      await ctx.action.run('setup', async () => {
        await ctx.update(d => {
          d.state.baronSetupApplied = true;
        });
        ctx.action.rule({
          type: 'setup.applied', rule: 'outsiderDelta', countDelta: 2
        });
        ctx.action.resolve({
          outcome: 'effective'
        });
      });
    }
  },
});
