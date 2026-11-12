import type {
  DeathEvent,
  MaladyLayer,
  NightSchedulePlan,
  NightScheduleView,
  PluginContext,
  RoleId,
  SetupCandidateView,
} from '@ticktale/core';
import { characterName, defineCharacter } from '../define-character.js';
import { chef } from '../townsfolk/chef.js';
import { empath } from '../townsfolk/empath.js';
import { fortuneTeller } from '../townsfolk/fortune-teller.js';
import { investigator } from '../townsfolk/investigator.js';
import { librarian } from '../townsfolk/librarian.js';
import { mayor } from '../townsfolk/mayor.js';
import { monk } from '../townsfolk/monk.js';
import { ravenkeeper } from '../townsfolk/ravenkeeper.js';
import { slayer } from '../townsfolk/slayer.js';
import { soldier } from '../townsfolk/soldier.js';
import { undertaker } from '../townsfolk/undertaker.js';
import { virgin } from '../townsfolk/virgin.js';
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
  /** 伪装角色的行动已经补插进哪一夜；防止同一夜的排期钩子跑两次。 */
  scheduledNight?: number;
}

/**
 * 酒鬼能冒充的镇民。当前已落地的镇民都在这里；新增镇民时要同步补上，
 * 否则说书人无法把他当作「不在场镇民」的伪装。
 */
const TOWNSFOLK = [
  washerwoman,
  librarian,
  investigator,
  empath,
  fortuneTeller,
  soldier,
  chef,
  undertaker,
  monk,
  ravenkeeper,
  virgin,
  slayer,
  mayor,
] as const;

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

/** 伪装角色的插件；伪装 id 不在池里（理论上不该发生）时返回 undefined。 */
function disguisePlugin(record: DrunkRecord | undefined) {
  return record
    ? TOWNSFOLK.find((plugin) => plugin.id === record.disguise)
    : undefined;
}

/**
 * 摘掉酒鬼自己施加的醉酒层。只有换角色会调这里：死亡不解除醉酒——酒鬼
 * 永远醉，复活后仍要有这层，伪装行动才继续被换成假信息（Architecture.md
 * §10 走查）。摘完即忘掉 handle，重复入口就是空操作。
 *
 * 伪装记录留着：它是玩家已经知道的认知身份，不是能力效果；留着才能让
 * 复活后再次进入夜晚管线时仍有身份可排。
 */
async function releaseDrunk(ctx: PluginContext): Promise<void> {
  const record = drunkRecord(ctx);
  if (!record?.layer) return;
  // 先忘掉 handle 再摘层：重复的换角色入口先后到达时，第二次就是空操作，
  // 不依赖宿主 `releaseMalady` 的幂等兜底。
  const layer = record.layer;
  delete record.layer;
  await ctx.releaseMalady(ctx.self, layer);
}

/**
 * 每夜按伪装角色补插一条行动：首夜读 `onFirstNight` / `firstNightOrder`，
 * 之后读 `onNight` / `order`。伪装角色当晚没有行动就什么都不插。
 *
 * 这里跑在状态修饰层之外 —— 酒鬼的排期不能因为永久醉酒被吞掉；补插出来
 * 的行动仍以酒鬼自己的身份、照常套状态层运行，所以吐给玩家的信息依旧由
 * 说书人编造（Architecture.md §4 / §7）。
 */
function scheduleDisguise(view: NightScheduleView): readonly NightSchedulePlan[] {
  const record = view.state.drunk as DrunkRecord | undefined;
  if (!record) {
    throw new Error('酒鬼在发牌阶段没有选定伪装');
  }
  if (record.scheduledNight === view.nightNumber) return [];

  const disguise = disguisePlugin(record);
  if (!disguise) return [];

  const firstNight = view.nightNumber === 1;
  const action = firstNight ? disguise.hooks.onFirstNight : disguise.hooks.onNight;
  const order = firstNight ? disguise.firstNightOrder : disguise.order;
  if (!action || order === undefined) return [];

  record.scheduledNight = view.nightNumber;
  return [{ action, order }];
}

/**
 * 死亡事件同样属于"玩家可感知的能力时刻"：守鸦人式"如果你在夜晚死亡，
 * 你会被唤醒"如果因为酒鬼没声明 `onDeath` 就静默跳过，玩家会发现自己
 * 没被叫醒。这里把事件原样转给伪装角色的同名钩子。
 *
 * 宿主在 `onDeath` 之后才跑 `onAbilityLost`，而死亡这一路不摘醉层（只有
 * 换角色摘），所以委托发生时滤镜始终在，行动里的 `learn` 仍会被状态修饰层
 * 换成假信息、`kill` 一类效果静默失效。`onOtherDeath` 同理。
 *
 * 不委托 `passive` / `onStatusQuery` / `onPerceiveQuery` / `winCondition`：
 * 那些是效果或别人看到的真相，酒鬼必须真的失效。
 */
async function disguisedDeath(ctx: PluginContext, event: DeathEvent): Promise<void> {
  await disguisePlugin(drunkRecord(ctx))?.hooks.onDeath?.(ctx, event);
}

async function disguisedOtherDeath(ctx: PluginContext, event: DeathEvent): Promise<void> {
  await disguisePlugin(drunkRecord(ctx))?.hooks.onOtherDeath?.(ctx, event);
}

/**
 * 酒鬼：发牌时由说书人挑一名镇民作为他的伪装，他从此一直醉酒，能力永不生效。
 *
 * 伪装在**发牌阶段**（`onSetup`）就定下，玩家拿到角色那一刻看到的就是
 * 这个认知身份，不必等首夜（DemandDesign 03 §4.5.3 / §6.2）。候选优先取
 * 不在场的镇民（Architecture.md §10 的走查）；已实现的镇民全部在场时退而
 * 使用在场镇民，保证酒鬼总有一个合法的认知角色。
 *
 * 首夜行动（`onFirstNight`，槽位 0）只负责给自己施加醉酒层，保证之后按
 * 伪装角色跑的行动已经带着滤镜。伪装角色的行动由 `onNightSchedule` 每夜
 * 补插：首夜按 `firstNightOrder` 选 `onFirstNight`，之后按 `order` 选
 * `onNight`。插入的动作按插入者身份（还是酒鬼）建上下文，又因为酒鬼已经
 * 醉酒，行动里的 `learn` 会被状态修饰层换成说书人的假信息，`kill` 一类
 * 的效果静默失效。
 *
 * 排期钩子必须绕开状态修饰层：`ctx.night` 对醉/毒拥有者是空操作，酒鬼
 * 在 `onFirstNight` 里自己插伪装行动只能奏效一次（首夜还没戴上滤镜时）；
 * 之后就再也插不进去了。
 *
 * 死亡事件类能力（"如果你在夜晚死亡，你会被唤醒"）走 `onDeath` /
 * `onOtherDeath` 的委托：事件已经到达酒鬼自己的插件，把同一份上下文转给
 * 伪装角色的同名钩子即可，不需要像排期那样改宿主的表。死亡这一路不摘
 * 醉层（只有换角色摘），滤镜仍在。白天公开事件与被动效果不委托——
 * 它们的失败本来就不可见（或被公开事件正常解释），委托反而会让酒鬼
 * 真的获得不属于自己的能力。
 *
 * 醉酒层由本插件自己施加 —— 说书人代施（`applierSeat: null`）的层插件
 * 摘不了。它只在换角色时摘：酒鬼永远醉，死亡不解除，复活后仍按伪装身份
 * 吃假话。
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

    onNightSchedule: scheduleDisguise,

    onDeath: disguisedDeath,

    onOtherDeath: disguisedOtherDeath,

    onFirstNight: async (ctx) => {
      const record = drunkRecord(ctx);
      if (!record) {
        throw new Error('酒鬼在发牌阶段没有选定伪装');
      }

      if (!record.layer) {
        record.layer = await ctx.applyMalady(ctx.self);
      }
    },

    onAbilityLost: async (ctx, event) => {
      // 死亡不解除醉酒：酒鬼永远醉，换掉角色才不再是酒鬼。
      if (event.reason !== 'roleChange') return;
      await releaseDrunk(ctx);
    },
  },
});
