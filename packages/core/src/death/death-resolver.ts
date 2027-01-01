import { findPlayer } from '../domain/game-state.js';
import type { GameState } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import { recordGameEvent } from '../journal/index.js';
import type { PluginContext } from '../plugin/plugin-context.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import type { DeathIntent } from './death-intent.js';
import type { DeathOutcome, PreventedDeath } from './death-outcome.js';
import { arbitrateDeath, isPiercing } from './stages/arbitrate.js';
import { absorbChain, foldChainOutcome, openChainFrame } from './stages/chain-deaths.js';
import type { ChainFrame } from './stages/chain-deaths.js';
import { collectPreventions } from './stages/collect-prevention.js';
import { collectDeathRestrictions } from './stages/collect-restriction.js';
import { applyDeath } from './stages/apply-death.js';
import { runDeathTriggers } from './stages/death-triggers.js';
import { runWillDeath } from './stages/will-die.js';
import { conditionalPrevention } from './stages/conditional-prevention.js';
import { DeathPipelineError } from './death-errors.js';
import { STORYTELLER_SEAT } from '../plugin/granted-ability.js';
import { activeAbilityBindings } from '../plugin/ability-presence.js';

/** A sacrifice can only be offered once every ordinary protection has failed. */
async function lethalReaction(state: GameState, deps: DeathResolverDeps, intent: DeathIntent): Promise<PreventedDeath | undefined> {
  const piercing = isPiercing(intent);
  for (const key of ['onFirstLethal','onSubstituteDeath'] as const) {
    if (piercing && key === 'onSubstituteDeath') break;
    for (const entry of activeAbilityBindings(state, deps.registry, deps)) {
      const hook = entry.plugin.hooks[key];
      if (hook && await hook(await entry.buildContext(), intent, piercing) && !piercing)
        return {player:{seat:entry.seat,alive:entry.alive},plugin:entry.role};
    }
  }
  return undefined;
}

async function concealment(state: GameState, deps: DeathResolverDeps, intent: DeathIntent) {
  for (const binding of activeAbilityBindings(state, deps.registry, deps)) {
    const hook = binding.plugin.hooks.onConcealDeath;
    if (!hook) continue;
    const ctx = await binding.buildContext();
    if (!hook(ctx,intent)) continue;
    // Plugin history deliberately omits hidden deaths. A revived seat has nevertheless died.
    if (state.journal.entries.some(({event}) => event.type === 'life.changed' && event.seat === intent.target.seat && !event.alive)) continue;
    return {seat:binding.seat,role:binding.role,instance:ctx.ability.rootInstanceId ?? ctx.ability.instanceId};
  }
  return undefined;
}

// 错误类住在独立叶子模块；这里继续转出，
// 保持既有导入路径可用。
export { DeathPipelineError } from './death-errors.js';

export interface DeathResolverDeps {
  readonly registry: CharacterRegistry;
  /**
   * Builds the full `PluginContext` for one seat — the engine seam, same shape
   * as the night pipeline's context builder (Architecture.md §6). The built
   * context's `kill` maps back onto `submit`: the host tags the acting ability
   * onto the intent (`source`, the submitter's seat, and its own tags), then
   * merges the plugin's `KillOptions` (`tags`, optional `sourceSeat` override).
   * Invoked per hook, only when the plugin declares one.
   *
   * 交付真实上下文；被动与死亡钩子自行判断醉毒、模拟模式和效果清理。
   */
  readonly buildContext: (player: Player) => PluginContext | Promise<PluginContext>;
  readonly buildGrantedContext?: (grant: import('../plugin/granted-ability.js').GrantedAbility) => PluginContext | Promise<PluginContext>;
}

/**
 * The death settlement pipeline's entry (Architecture.md §6). Each submitted
 * intent resolves independently through the five stages; intents submitted
 * while one is resolving — a hook's or a prevention passive's `ctx.kill` —
 * become its chain and resolve recursively before the parent outcome folds
 * them in. Errors from plugin code propagate to the caller; the room layer
 * reports them like any other command error.
 */
export interface DeathResolver {
  submit(intent: DeathIntent, contexts?: Pick<DeathResolverDeps,'buildContext' | 'buildGrantedContext'>): Promise<DeathOutcome>;
}

async function allowDemonKill(state: GameState, deps: DeathResolverDeps, intent: DeathIntent, target: Player): Promise<boolean> {
  const grant = state.grantedAbilities?.find(item => item.id === String(intent.source));
  const attacker = intent.sourceSeat === null ? undefined : findPlayer(state, intent.sourceSeat);
  const context = grant && deps.buildGrantedContext
    ? await deps.buildGrantedContext(grant)
    : await deps.buildContext(attacker ?? target);
  return context.storyteller.decide({
    type: 'freeform', prompt: `允许这次恶魔击杀使${target.seat}号死亡吗？`,
    form: {type:'booleanRuling', yesLabel:'允许本次击杀', noLabel:'阻止本次击杀'},
    schema: {parse(value: unknown) {
      if (typeof value !== 'boolean') throw new Error('需要明确选择允许或阻止本次击杀');
      return value;
    }},
  });
}

/**
 * Creates the resolver for one game. The state is authoritative and mutated in
 * place behind the room's serial command queue; every submit re-reads the
 * target's record by seat, so a stale `PlayerRef` (its `alive` snapshot already
 * outdated) still resolves against the truth.
 */
export function createDeathResolver(
  state: GameState,
  defaultDeps: DeathResolverDeps,
): DeathResolver {
  // The innermost in-flight resolution. A submit that arrives while it is set
  // is a chain of that intent; only the room's serial queue may start a
  // top-level submission, so this stack never interleaves across commands.
  let active: ChainFrame | undefined;
  let deathSequence = state.journal.entries.length;

  const submit: DeathResolver['submit'] = async (intent,contexts) => {
    if (state.deathResolutionFailed) throw new DeathPipelineError('death resolution cannot continue after an interrupted death');
    const target = findPlayer(state, intent.target.seat);
    if (!target) throw new DeathPipelineError(`no player occupies seat ${intent.target.seat}`);
    const deps = contexts ? {...defaultDeps,...contexts} : defaultDeps;
    const related = intent.actionId ? [...state.journal.entries].reverse().find(entry => entry.actionId === intent.actionId && entry.presentation)?.presentation : undefined;
    const sequence = ++deathSequence;
    const fallbackId = intent.actionId ?? `${state.gameId}:death:${sequence}`;
    const presentation = intent.presentation ?? {
      actionId: fallbackId, groupId: related?.groupId ?? fallbackId,
      ...(related?.parentActionId ? { parentActionId: related.parentActionId } : {}),
      // Direct host submissions have no context allocator. Journal order still gives each result a unique step.
      stepIndex: state.journal.entries.length + sequence,
    };
    const parent = active;
    const frame = openChainFrame();
    active = frame;
    try {
      let preventedBy: readonly PreventedDeath[] = [];
      let bypassedPreventions: readonly PreventedDeath[] = [];
      if (target.alive || target.registeredAlive) {
        // Restrictions stop the lethal effect before ordinary protection.
        // Without a restriction, piercing still consults ordinary immunities;
        // stage 2 voids those verdicts without exposing a different question.
        const restrictions = await collectDeathRestrictions(state, deps, intent);
        const preventions = restrictions.length ? [] : await collectPreventions(state, deps, intent);
        const verdict = arbitrateDeath(intent, preventions, restrictions);
        if (isPiercing(intent) && !restrictions.length) bypassedPreventions = preventions;
        if (verdict.kind === 'prevented') {
          preventedBy = verdict.preventions;
        } else {
          // Before stage 3, only the dying player's own `onWillDeath` may
          // replace the death. Protection (stage 1/2) has already won, so a
          // redirected death cannot fire on top of a save. Piercing intents
          // are unstoppable and are not consulted at all — the hook is
          // storyteller-visible only, so skipping it leaks nothing to players.
          // A concealed death can still be reversed by conditional prevention (e.g. 画皮).
          // Only a living target can incur a new sacrifice, prediction or conversion.
          let replacement: PreventedDeath | null | undefined = isPiercing(intent)
            ? null
            : await conditionalPrevention(state, deps, intent) ?? await runWillDeath(state, deps, intent, target);
          if (replacement) {
            preventedBy = [replacement];
          } else if (state.phase === 'night' && state.arbitraryDeathNight === state.dayNumber + 1 && intent.tags.includes('demon-ability')
            && !await allowDemonKill(state, deps, intent, target)) {
            const policy = state.arbitraryDeathSource;
            const seat = policy?.seat ?? STORYTELLER_SEAT;
            preventedBy = [{ player: {seat, alive: findPlayer(state, seat)?.alive ?? false}, plugin: policy?.role ?? 'arbitrary-deaths' }];
          } else if (target.alive && (replacement = await lethalReaction(state, deps, intent))) {
            preventedBy = [replacement];
          } else if (target.alive && intent.replaceLethal && await intent.replaceLethal() !== false) {
            // The replacement has settled this hit.
          } else if (target.registeredAlive) {
            // A lethal hit that got through reveals the earlier death. Do not fire it twice.
            delete target.registeredAlive;
            delete target.registeredAliveBy;
            target.votes = 1;
            const reveal = deps.registry.get(target.role)?.hooks.onDeathRevealed;
            if (reveal) await reveal(await deps.buildContext(target), {
              player:{seat:target.seat,alive:false}, tags:intent.tags, sourceSeat:intent.sourceSeat, phase:state.phase,
            });
          } else if (target.alive) {
            await intent.beforeLethal?.();
            const by = intent.secretBy ?? (!intent.secret && await concealment(state, deps, intent));
            if (by) {
              target.registeredAliveBy = by;
              intent = {...intent,secret:true};
            }
            applyDeath(target, intent.secret);
            const team = deps.registry.get(target.role)?.team;
            if (team && intent.onDeathCommitted) {
              await intent.onDeathCommitted(Object.freeze({ role: target.role, team, alignment: target.alignment }),
                Object.freeze({ seat: target.seat, alive: false }));
            }
            // Stage 3. The snapshot reads alive: false — hooks observe the
            // death, not the dying.
            frame.deaths.push({ seat: target.seat, alive: false });
            // The game log's storyteller entry, tags and all (Logging.md
            // §2.3). Chains re-enter `submit`, so every link gets its own
            // entry in chronological order; the players' public death record
            // is a separate entry written by the announcement action at dawn,
            // not here — a night death must not leak to log readers early.
            recordGameEvent(state, { audience: {kind:'truth'}, ...(intent.actionId ? {actionId:intent.actionId}:{}), event: {type:'life.changed',seat:target.seat,alive:false} });
            // Stage 4; chains submitted here re-enter `submit` and land on
            // this frame via `absorbChain` as they complete.
            if (intent.deferReactions) intent.deferReactions(() => runDeathTriggers(state, deps, intent, target));
            else await runDeathTriggers(state, deps, intent, target);
          }
        }
      }

      // Stage 5: fold everything the frame recorded — chains resolved
      // recursively above, deaths in chronological order.
      const outcome = foldChainOutcome(frame, preventedBy);
      recordGameEvent(state, {
        audience: { kind: 'truth' },
        ...(intent.actionId ? { actionId: intent.actionId } : {}),
        presentation,
        event: {
          type: 'death.resolved',
          ...(intent.hostSeat !== undefined ? { hostSeat: intent.hostSeat } : {}),
          ...(bypassedPreventions.length ? {
            bypassedPreventions: bypassedPreventions.map(prevention => ({
              seat: prevention.player.seat === STORYTELLER_SEAT ? null : prevention.player.seat,
              role: prevention.plugin,
            })),
          } : {}),
          ...(preventedBy.length ? {
            preventedBy: preventedBy.map(prevention => ({
              seat: prevention.player.seat === STORYTELLER_SEAT ? null : prevention.player.seat,
              role: prevention.plugin,
            })),
          } : {}),
          seat: target.seat,
          outcome: outcome.actuallyDied.some(player => player.seat === target.seat)
            ? 'killed'
            : preventedBy.length ? 'prevented' : 'noChange',
          sourceSeat: intent.sourceSeat,
          tags: intent.secret ? [...intent.tags, 'secret'] : [...intent.tags],
          ...(intent.originActionId ? { originActionId: intent.originActionId } : {}),
        },
      });
      if (parent) {
        absorbChain(parent, { intent, outcome });
      }
      return outcome;
    } catch (cause) {
      state.deathResolutionFailed = true;
      throw cause;
    } finally {
      active = parent;
    }
  };

  return { submit };
}
