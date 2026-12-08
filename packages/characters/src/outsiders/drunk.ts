import type { CharacterHooks, DeathEvent, EffectId, NightContext, PluginState, NightSchedulePlan, NightScheduleView, PluginContext, RoleId, SetupCandidateView, } from '@ticktale/core';
import { characterName, defineCharacter } from '../define-character.js';
/**
* 说书人选定伪装后写下的日志类型。发牌阶段 `onSetup` 的返回值才是身份送达
* 通道，这条日志只作说书人可见的行动记录（插件读不到宿主的认知快照）。
*/
const DRUNK_DISGUISE_PROMPT = '酒鬼：选择他自以为是的镇民角色（优先不在场的镇民）';
interface DrunkRecord {
  readonly disguise: RoleId;
  effectId?: EffectId;
  simulatedState?: PluginState;
}
  /**
* 酒鬼能冒充的镇民 id。大厅候选与发牌时复查共用同一份规则：先限定在剧本内
* 的已实现镇民，再优先不在场者；全都在场时退回剧本内的全部镇民。
*/
export function drunkDisguiseCandidates(
  view: Pick<SetupCandidateView, 'seats' | 'scriptRoles'> & { registry: Pick<SetupCandidateView['registry'], 'all'> },
): readonly RoleId[] {
  const script = new Set(view.scriptRoles);
  const available = view.registry.all().filter(plugin => plugin.team === 'townsfolk' && script.has(plugin.id));
  const inPlay = new Set(view.seats.map((seat) => seat.role));
  const notInPlay = available.filter((plugin) => !inPlay.has(plugin.id));
  const pool = notInPlay.length > 0 ? notInPlay : available;
  return pool.map((plugin) => plugin.id);
}
function drunkRecord(ctx: PluginContext): DrunkRecord | undefined {
  return ctx.state.drunk as DrunkRecord | undefined;
}
/** 伪装角色的插件；伪装 id 不在池里（理论上不该发生）时返回 undefined。 */
function disguisePlugin(ctx: Pick<PluginContext, 'character'>, record: DrunkRecord | undefined) {
  return record
    ? ctx.character(record.disguise)
    : undefined;
}
/** Role loss ends the effect and simulated memory, retaining the identity already learned. */
async function releaseDrunk(ctx: PluginContext): Promise<void> {
  const previous = drunkRecord(ctx);
  if (!previous || (!previous.effectId && !previous.simulatedState))
    return;
  await ctx.update(draft => {
    const record = draft.state.drunk as DrunkRecord;
    if (record.effectId)
      draft.effects.end(record.effectId);
    delete record.effectId;
    delete record.simulatedState;
  });
}
/** Reacquiring Drunk rebinds the permanent effect at the next scheduled action. */
async function ensureDrunkenness(ctx: PluginContext): Promise<void> {
  const record = drunkRecord(ctx);
  if (!record)
    throw new Error('酒鬼在发牌阶段没有选定伪装');
  const effect = record.effectId ? ctx.effects.get(record.effectId) : undefined;
  if (effect && effect.state !== 'ended')
    return;
  return ctx.action.run('identityEffect', async () => {
    await ctx.update(draft => {
      const current = draft.state.drunk as DrunkRecord;
      current.effectId = draft.effects.create({
        target: ctx.self.seat, kind: 'drunk', key: 'drunk-identity'
      });
    });
    ctx.action.resolve({
      outcome: 'effective', targetSeat: ctx.self.seat
    });
  });
}
function scheduleDisguise(view: NightScheduleView): readonly NightSchedulePlan[] {
  const record = view.state.drunk as DrunkRecord | undefined;
  if (!record) {
    throw new Error('酒鬼在发牌阶段没有选定伪装');
  }
  const disguise = view.character?.(record.disguise);
  if (!disguise)
    return [];
  if (!view.self.alive && !disguise.actsWhileDead) return [];
  const revivalFirst = !!view.revived && !disguise.hooks.onNight && !!disguise.hooks.onFirstNight;
  const firstNight = view.nightNumber === 1 || revivalFirst;
  const action = firstNight ? disguise.hooks.onFirstNight : disguise.hooks.onNight;
  const order = firstNight ? disguise.firstNightOrder : disguise.order;
  const instanceId = view.ability.instanceId;
  return [{
      ...(revivalFirst ? { onRevival: 'immediate' as const } : {}),
      order: order ?? 0, action: async (ctx) => {
        const current = drunkRecord(ctx);
        const active = () => ctx.ability.role === 'drunk' && ctx.ability.active !== false && (ctx.self.alive || disguise.actsWhileDead === true) && ctx.ability.instanceId === instanceId;
        if (!current || !active())
          return;
        await ensureDrunkenness(ctx);
        if (!active())
          return;
        const simulated = ctx.simulate(current.disguise, ['drunk', 'simulatedState']);
        const plans = disguise.hooks.onNightSchedule?.({ character: ctx.character, self: simulated.self, players: simulated.players, state: simulated.state, ability: simulated.ability, nightNumber: ctx.nightNumber });
        for (const plan of plans ?? []) {
          // A first-information planner can return the very hook this wrapper
          // is already executing immediately after late acquisition/revival.
          if (plan.action === action) continue;
          ctx.night.insert(async () => {
            if (ctx.ability.active === false || (!ctx.self.alive && !disguise.actsWhileDead)) return;
            await plan.action(Object.assign(ctx.simulate(current.disguise, ['drunk', 'simulatedState']), { nightNumber: ctx.nightNumber }) as NightContext);
          }, { order: plan.order });
        }
        if (action) await action(Object.assign(simulated, {
          nightNumber: ctx.nightNumber
        }) as NightContext);
      }
    }];
}
/** Forward observations through an explicitly simulated binding; no passive verdict is borrowed. */
async function forwardDisguised(ctx: PluginContext, key: keyof CharacterHooks, event?: unknown): Promise<void> {
  const record = drunkRecord(ctx); const plugin = disguisePlugin(ctx, record);
  if (!record || !plugin || (!ctx.self.alive && !plugin.actsWhileDead)) return;
  const hook = plugin.hooks[key];
  if (typeof hook === 'function') await (hook as (context: PluginContext, event: unknown) => unknown)(ctx.simulate(record.disguise, ['drunk', 'simulatedState']), event);
}
async function disguisedDeath(ctx: PluginContext, event: DeathEvent): Promise<void> {
  const record = drunkRecord(ctx);
  if (record)
    await disguisePlugin(ctx, record)?.hooks.onDeath?.(ctx.simulate(record.disguise, ['drunk', 'simulatedState']), event);
}
async function disguisedOtherDeath(ctx: PluginContext, event: DeathEvent): Promise<void> {
  const record = drunkRecord(ctx);
  if (record)
    await disguisePlugin(ctx, record)?.hooks.onOtherDeath?.(ctx.simulate(record.disguise, ['drunk', 'simulatedState']), event);
}
export const drunk = defineCharacter('drunk', '酒鬼', {
  grimoire: { perception: drunkDisguiseCandidates },
  team: 'outsider',
  concealedInformationSource: true,
  dayAbilities: {
    actual: (ctx, id) => { const record = drunkRecord(ctx); const plugin = disguisePlugin(ctx, record);
      return record && plugin ? plugin.dayAbilities?.actual?.(ctx.simulate(record.disguise, ['drunk', 'simulatedState']), id) : undefined; },
    nominationReference: (ctx, event) => { const record = drunkRecord(ctx); const plugin = disguisePlugin(ctx, record);
      return record && plugin ? plugin.dayAbilities?.nominationReference?.(ctx.simulate(record.disguise, ['drunk', 'simulatedState']), event) ?? {} : {}; },
    preview: ctx => { const record = drunkRecord(ctx); const plugin = disguisePlugin(ctx, record);
      return record && plugin ? plugin.dayAbilities?.preview?.(ctx.simulate(record.disguise, ['drunk', 'simulatedState'])) ?? [] : []; },
  },
  actsWhileDead: true,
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
        return {
          role: existing.disguise, alignment: ctx.self.alignment
        };
      }
      return ctx.action.run('setup', async () => {
        const seats: {
          seat: number;
          role: RoleId;
        }[] = [];
        for (const player of ctx.players) {
          seats.push({
            seat: player.seat, role: player.role
          });
        }
        const candidates = drunkDisguiseCandidates({
          seats, scriptRoles: ctx.scriptRoles.map((role) => role.id), registry: { all: () => ctx.scriptRoles.flatMap(role => { const plugin = ctx.character(role.id); return plugin ? [plugin] : []; }) }
        });
        const preset = ctx.setup.choices.disguise;
        if (preset !== undefined && !candidates.includes(preset)) {
          throw new Error(`酒鬼的预选伪装 ${preset} 不在当前候选镇民之中`);
        }
        let disguise = preset;
        if (disguise === undefined) {
          const pool = candidates.map((id) => ctx.character(id)!);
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
        await ctx.update(draft => {
          draft.state.drunk = {
            disguise
          } satisfies DrunkRecord;
        });
        ctx.action.rule({
          type: 'setup.applied', rule: 'disguise', selectedRole: disguise
        });
        ctx.action.resolve({
          outcome: 'effective'
        });
        return {
          role: disguise, alignment: ctx.self.alignment
        };
      });
    },
    onNightSchedule: scheduleDisguise,
    onDeath: disguisedDeath,
    onOtherDeath: disguisedOtherDeath,
    onFirstNight: ensureDrunkenness,
    onPrivateVisit: (ctx, event) => forwardDisguised(ctx, 'onPrivateVisit', event),
    onPublicClaim: (ctx, event) => forwardDisguised(ctx, 'onPublicClaim', event),
    onNomination: (ctx, event) => forwardDisguised(ctx, 'onNomination', event),
    onExecution: (ctx, event) => forwardDisguised(ctx, 'onExecution', event),
    onExecutionCommitted: (ctx, event) => forwardDisguised(ctx, 'onExecutionCommitted', event),
    onVoteResult: (ctx, event) => forwardDisguised(ctx, 'onVoteResult', event),
    onDawn: (ctx, event) => forwardDisguised(ctx, 'onDawn', event),
    onDusk: (ctx, event) => forwardDisguised(ctx, 'onDusk', event),
    onStatusChanged: (ctx, event) => forwardDisguised(ctx, 'onStatusChanged', event),
    onRoleChanged: (ctx, event) => forwardDisguised(ctx, 'onRoleChanged', event),
    onAlignmentChanged: (ctx, event) => forwardDisguised(ctx, 'onAlignmentChanged', event),
    onChosen: (ctx, event) => forwardDisguised(ctx, 'onChosen', event),
    onRevived: async ctx => { await forwardDisguised(ctx, 'onRevived'); await ensureDrunkenness(ctx); },
    passive: { expectedNightWake: ctx => {
      const record = drunkRecord(ctx); const plugin = disguisePlugin(ctx, record);
      return !!record && !!plugin?.hooks.passive?.expectedNightWake?.(ctx.simulate(record.disguise, ['drunk', 'simulatedState']));
    } },
    onAbilityLost: async (ctx, event) => {
      // 死亡不解除醉酒：酒鬼永远醉，换掉角色才不再是酒鬼。
      const record = drunkRecord(ctx);
      if (record)
        await disguisePlugin(ctx, record)?.hooks.onAbilityLost?.(ctx.simulate(record.disguise, ['drunk', 'simulatedState']), event);
      if (event.reason === 'roleChange')
        await releaseDrunk(ctx);
    },
  },
});
