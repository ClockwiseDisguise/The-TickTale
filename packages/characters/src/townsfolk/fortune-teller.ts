import { playerRef, informationRef, originalChoice } from '../ability/ability.js';
import { deliverInformationPlan, registrationOutcomes } from '../ability/information-plan.js';
import type { GameInformation, NightContext, PlayerRef, PluginContext, } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
/** 占卜师看到的信息：所选的两人中是否有恶魔。 */
export type DemonAmongTwoInfo = Extract<GameInformation, {
  type: 'demonAmongTwo';
}>;
interface FortuneTellerRecord {
  /** 只有这一个座位会被占卜师视为恶魔，且不影响其他角色的查询。 */
  readonly redHerringSeat: number;
}
function fortuneTellerRecord(ctx: PluginContext): FortuneTellerRecord | undefined {
  return ctx.state.fortuneTeller as FortuneTellerRecord | undefined;
}
/**
* 首次占卜前定下干扰项：一名真实善良的玩家，此后对占卜师始终登记为恶魔。
*
* 干扰项是查询者自己的规则，只在本插件判定"有没有恶魔"时生效，不注册到
* 感知层。由同一个占卜行动在玩家选人前选一次，局中换角也沿用该入口。
* 酒鬼补插的假占卜师行动 `ctx.self.role` 仍是酒鬼，
* 不会凭空造出一个真实的干扰项。
*/
async function ensureRedHerring(ctx: PluginContext): Promise<void> {
  if (fortuneTellerRecord(ctx) || ctx.ability.mode === 'simulated') {
    return;
  }
  const candidates: PlayerRef[] = [];
  for (const player of ctx.players) {
    if (!player.alive)
      continue;
    const truth = player;
    if (truth.alignment === 'good')
      candidates.push(playerRef(player));
  }
  if (candidates.length === 0)
    return;
  const [picked] = await ctx.storyteller.decide({
    type: 'choosePlayer',
    prompt: '占卜师：选择一名善良玩家作为干扰项。',
    candidates,
    count: {
      min: 1, max: 1
    },
  });
  if (!picked) {
    throw new Error('占卜师：说书人没有选出干扰项');
  }
  await ctx.update(draft => {
    draft.state.fortuneTeller = {
      redHerringSeat: picked.seat
    } satisfies FortuneTellerRecord;
  });
  ctx.action.rule({
    type: 'setup.applied', rule: 'redHerring', targetSeat: picked.seat
  });
}
/**
* 每夜选两名玩家，得知其中是否有恶魔。恶魔按登记后的队伍判断（陌客可以
* 被当作恶魔），干扰项则按首次行动前选定的座位直接算作恶魔。
*/
async function divine(ctx: NightContext): Promise<void> {
  return ctx.action.run('divination', async () => {
    await ensureRedHerring(ctx);
    const picked = await ctx.choose.players({
      prompt: '占卜师：选择两名玩家，你会得知他们之中是否有恶魔',
      candidates: ctx.players.map(playerRef),
      count: 2,
    });
    const [first, second] = picked;
    if (!first || !second) {
      throw new Error('占卜师：必须选择两名玩家');
    }
    const redHerringSeat = fortuneTellerRecord(ctx)?.redHerringSeat;
    const registration = await ctx.registration.prepare([first, second].filter(player => player.seat !== redHerringSeat)
      .map(player => ({ player, reading: 'role', purpose: 'demonAmongTwo' })));
    const message = (yes: boolean): GameInformation => ({ type: 'demonAmongTwo', players: [informationRef(originalChoice(ctx, first)), informationRef(originalChoice(ctx, second))], yes });
    const evaluate = (identities: ReadonlyMap<number, { team: string }>): GameInformation => message([first, second]
      .some(player => player.seat === redHerringSeat || identities.get(player.seat)?.team === 'demon'));
    // The marked seat may itself have become a Demon since setup. Keep it out
    // of registration as before, and only expose it if it changes the reading.
    const decisive = redHerringSeat !== undefined && picked.some(player => player.seat === redHerringSeat)
      && ctx.players.find(player => player.seat === redHerringSeat)?.team !== 'demon'
      && ctx.demonHolder?.()?.seat !== redHerringSeat
      && !registration.queries.some(query => query.actual.team === 'demon');
    await deliverInformationPlan(ctx, registration, { prompt: '请告知占卜师选择的两名玩家中有无恶魔：', outcomes: await registrationOutcomes(ctx, registration, evaluate, identity => identity.team === 'demon' ? 'demon' : 'other'),
      messages: [message(false), message(true)], actual: evaluate(new Map(registration.queries.map(query => [query.targetSeat, query.actual]))), consideredSeats: [first.seat, second.seat],
      ...(decisive ? { referenceDetails: { decisiveRedHerring: redHerringSeat } } : {}) });
  });
}
/** 占卜师：每夜选两名玩家，得知他们之中是否有恶魔；始终有一名善良干扰项。 */
export const fortuneTeller = defineCharacter('fortuneteller', '占卜师', {
  team: 'townsfolk',
  firstNightOrder: 250,
  order: 250,
  hooks: {
    onFirstNight: divine,
    onNight: divine,
  },
});
