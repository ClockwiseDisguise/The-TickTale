import type { MaladyLayer, PluginContext, RoleId, SetupCandidateView } from '@ticktale/core';
import { characterName, defineCharacter } from '../define-character.js';
import { empath } from '../townsfolk/empath.js';
import { fortuneTeller } from '../townsfolk/fortune-teller.js';
import { investigator } from '../townsfolk/investigator.js';
import { librarian } from '../townsfolk/librarian.js';
import { washerwoman } from '../townsfolk/washerwoman.js';

/**
 * 说书人选定伪装后写下的日志类型。发牌阶段 `onSetup` 的返回值才是身份送达
 * 通道，这条日志只作说书人可见的行动记录（插件读不到宿主的认知快照）。
 */
export const DRUNK_DISGUISE_LOG_TYPE = 'drunkDisguise';

const DRUNK_DISGUISE_PROMPT = '酒鬼：选择他自以为是的镇民角色（优先不在场的镇民）';

interface DrunkRecord {
  readonly disguise: RoleId;
  /** 首夜行动里才施加；发牌时玩家还没开始行动。 */
  layer?: MaladyLayer;
  /** 伪装角色的首夜行动已经补插过。 */
  scheduled?: boolean;
}

/**
 * 酒鬼能冒充的镇民。当前已落地的镇民都在这里；新增镇民时要同步补上，
 * 否则说书人无法把他当作「不在场镇民」的伪装。
 */
const TOWNSFOLK = [washerwoman, librarian, investigator, empath, fortuneTeller] as const;

/**
 * 酒鬼能冒充的镇民 id。大厅候选与发牌时复查共用同一份规则：优先不在场的
 * 已实现镇民；全都在场时退回全部。
 */
export function drunkDisguiseCandidates(
  view: Pick<SetupCandidateView, 'seats'>,
): readonly RoleId[] {
  const inPlay = new Set(view.seats.map((seat) => seat.role));
  const notInPlay = TOWNSFOLK.filter((plugin) => !inPlay.has(plugin.id));
  const pool = notInPlay.length > 0 ? notInPlay : TOWNSFOLK;
  return pool.map((plugin) => plugin.id);
}

function drunkRecord(ctx: PluginContext): DrunkRecord | undefined {
  return ctx.state.drunk as DrunkRecord | undefined;
}

/**
 * 摘掉酒鬼自己施加的醉酒层。`onAbilityLost` 可能在死亡与换角色两个入口
 * 各到达一次，重复解除由 `releaseMalady` 的幂等语义兜住。
 */
async function releaseDrunk(ctx: PluginContext): Promise<void> {
  const record = drunkRecord(ctx);
  if (!record) return;
  delete ctx.state.drunk;
  if (record.layer) {
    await ctx.releaseMalady(ctx.self, record.layer);
  }
}

/**
 * 酒鬼：发牌时由说书人挑一名镇民作为他的伪装，他从此一直醉酒，能力永不生效。
 *
 * 伪装在**发牌阶段**（`onSetup`）就定下，玩家拿到角色那一刻看到的就是
 * 这个认知身份，不必等首夜（DemandDesign 03 §4.5.3 / §6.2）。候选优先取
 * 不在场的镇民（Architecture.md §10 的走查）；当前镇民池只有三名，6 人局
 * 恰好全部在场，此时退而使用在场镇民，保证酒鬼总有一个合法的认知角色。
 *
 * 首夜行动（`onFirstNight`，槽位 0）只做两件事：给自己施加醉酒层，并把
 * 伪装角色的首夜行动按其行动值补插进调度表。插入的动作按插入者身份
 * （还是酒鬼）建上下文，又因为酒鬼已经醉酒，行动里的 `learn` 会被状态
 * 修饰层换成说书人的假信息，`kill` 一类的效果静默失效。
 *
 * 醉酒层由本插件自己施加、自己在 `onAbilityLost` 里摘掉 —— 说书人代施
 * （`applierSeat: null`）的层插件摘不了，也不该让酒鬼死后继续醉酒。
 */
export const drunk = defineCharacter('drunk', '酒鬼', {
  team: 'outsider',
  firstNightOrder: 0,
  setup: {
    requirements: [
      {
        id: 'disguise',
        kind: 'role',
        prompt: DRUNK_DISGUISE_PROMPT,
        candidates: drunkDisguiseCandidates,
      },
    ],
  },
  hooks: {
    onSetup: async (ctx) => {
      // 一局只选一次；重放/重复发牌沿用同一个伪装。
      const existing = drunkRecord(ctx);
      if (existing) {
        return { role: existing.disguise, alignment: ctx.self.alignment };
      }

      const seats: { seat: number; role: RoleId }[] = [];
      for (const player of ctx.players) {
        seats.push({ seat: player.seat, role: (await ctx.query.truePerceive(player)).role });
      }
      const candidates = drunkDisguiseCandidates({ seats });
      const preset = ctx.setup.choices.disguise;
      if (preset !== undefined && !candidates.includes(preset)) {
        throw new Error(`酒鬼的预选伪装 ${preset} 不在当前候选镇民之中`);
      }

      let disguise = preset;
      if (disguise === undefined) {
        const pool = candidates.map(
          (id) => TOWNSFOLK.find((plugin) => plugin.id === id)!,
        );
        const chosen = await ctx.storyteller.decide({
          type: 'chooseRole',
          prompt: DRUNK_DISGUISE_PROMPT,
          candidates: pool.map((plugin) => ({
            id: plugin.id,
            name: characterName(plugin.id) ?? plugin.id,
            team: plugin.team,
          })),
        });
        if (!candidates.includes(chosen.id)) {
          throw new Error(`酒鬼的伪装 ${chosen.id} 不在候选镇民之中`);
        }
        disguise = chosen.id;
      }

      ctx.state.drunk = { disguise } satisfies DrunkRecord;
      await ctx.log(
        { type: DRUNK_DISGUISE_LOG_TYPE, role: disguise },
        'storyteller',
      );
      return { role: disguise, alignment: ctx.self.alignment };
    },

    onFirstNight: async (ctx) => {
      const record = drunkRecord(ctx);
      if (!record) {
        throw new Error('酒鬼在发牌阶段没有选定伪装');
      }

      if (!record.layer) {
        record.layer = await ctx.applyMalady(ctx.self);
      }
      if (record.scheduled) {
        return;
      }

      const role = TOWNSFOLK.find((plugin) => plugin.id === record.disguise);
      if (role?.firstNightOrder !== undefined && role.hooks.onFirstNight) {
        ctx.night.insert(role.hooks.onFirstNight, { order: role.firstNightOrder });
      }
      record.scheduled = true;
    },

    onAbilityLost: async (ctx) => {
      await releaseDrunk(ctx);
    },
  },
});
