import { impaired, informationRef, playerRef } from '../ability/ability.js';
import { planInformation } from '../ability/information-plan.js';
import type { DeathEvent, NightContext, PlayerRef, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';

interface GrandmotherRecord {
  /** 首夜得知的那名善良玩家。 */
  readonly seat: number;
}

function grandmotherRecord(ctx: PluginContext): GrandmotherRecord | undefined {
  return ctx.state.grandmother as GrandmotherRecord | undefined;
}

/**
 * 首夜由说书人挑一名登记为善良的玩家，告知其登记角色。醉毒时挑选范围放宽到
 * 任意玩家，但不建立"孙子"记录，假信息由信息助手交给说书人编造。
 */
async function chooseGrandchild(ctx: NightContext): Promise<void> {
  return ctx.action.run('information', async () => {
    const impairedAbility = impaired(ctx);
    const candidates: PlayerRef[] = [];
    for (const player of ctx.players) {
      if (!impairedAbility && (await ctx.registration.identity(player, 'alignment')).alignment !== 'good')
        continue;
      candidates.push(playerRef(player));
    }
    const [picked] = await ctx.storyteller.decide({
      type: 'choosePlayer',
      prompt: impairedAbility
        ? '祖母醉酒或中毒：请说书人选择一名要告知祖母的玩家；随后可调整告知的角色，不建立孙子关系'
        : '祖母：请说书人指定一名善良玩家作为孙子；祖母将得知该玩家及其角色，无需自行选择',
      candidates,
      count: {
        min: 1, max: 1
      },
    });
    const chosen = candidates.find(candidate => candidate.seat === picked?.seat);
    if (!chosen) {
      throw new Error('祖母：说书人没有选出玩家');
    }
    if (!impairedAbility) {
      await ctx.update(draft => {
        draft.state.grandmother = {
          seat: chosen.seat
        } satisfies GrandmotherRecord;
      });
    }
    // Relationship is already established at the original acceptance boundary.
    await planInformation(ctx, { prompt: '祖母：选择告知已指定玩家的角色',
      reads: [{ player: chosen, reading: 'role' }],
      messages: ctx.scriptRoles.map(role => ({ type: 'playerRole', player: informationRef(chosen), role: role.id })),
      evaluate: identities => [{ type: 'playerRole', player: informationRef(chosen), role: identities.get(chosen.seat)!.role }],
      consideredSeats: [chosen.seat] });
  });
}

/**
 * 只在恶魔能力致死时跟随：处决、说书人下刀与其他来源都不算。死亡由本插件
 * 通过 `ctx.kill` 提交，照常走保护与免疫管道。
 */
async function followGrandchild(ctx: PluginContext, event: DeathEvent): Promise<void> {
  const record = grandmotherRecord(ctx);
  if (!record || event.player.seat !== record.seat || !event.tags.includes('demon-ability') || impaired(ctx)) {
    return;
  }
  return ctx.action.run('passive', async () => {
    await ctx.update(draft => {
      delete draft.state.grandmother;
    });
    const result = await ctx.kill({
      seat: ctx.self.seat, alive: ctx.self.alive
    });
    ctx.action.resolve({
      outcome: result.actuallyDied.some(player => player.seat === ctx.self.seat) ? 'effective' : 'noChange',
      targetSeat: ctx.self.seat,
    });
  });
}

async function clearRecord(ctx: PluginContext): Promise<void> {
  await ctx.update(draft => {
    delete draft.state.grandmother;
  });
}

/** 祖母：首夜得知一名善良玩家和他的角色；如果恶魔杀死了他，你也会死亡。 */
export const grandmother = defineCharacter('grandmother', '祖母', {
  team: 'townsfolk',
  firstNightOrder: 222,
  order: 222,
  hooks: {
    onFirstNight: chooseGrandchild,
    onOtherDeath: async (ctx, event) => {await ctx.interactions.emit({type: 'otherDeath', event}); await followGrandchild(ctx, event);},
    winClaim: async (ctx, event) => {const verdict = await ctx.interactions.winCondition(event); return verdict === 'defer' ? null : verdict;},
    onAbilityLost: async (ctx, event) => {await clearRecord(ctx); if (event.reason === 'roleChange') await ctx.update(draft => {delete draft.state.leviathanGrandmotherExecution;});},
  },
});
