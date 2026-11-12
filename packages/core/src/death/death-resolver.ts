import { findPlayer } from '../domain/game-state.js';
import type { GameState } from '../domain/game-state.js';
import type { Player } from '../domain/player.js';
import { appendLogEntry } from '../log/game-log.js';
import type { PluginContext } from '../plugin/plugin-context.js';
import type { CharacterRegistry } from '../plugin/plugin-registry.js';
import type { DeathIntent } from './death-intent.js';
import type { DeathOutcome, PreventedDeath } from './death-outcome.js';
import { arbitrateDeath, isPiercing } from './stages/arbitrate.js';
import { absorbChain, foldChainOutcome, openChainFrame } from './stages/chain-deaths.js';
import type { ChainFrame } from './stages/chain-deaths.js';
import { collectPreventions } from './stages/collect-prevention.js';
import { applyDeath } from './stages/apply-death.js';
import { runDeathTriggers } from './stages/death-triggers.js';
import { runWillDeath } from './stages/will-die.js';
import { DeathPipelineError } from './death-errors.js';

// 错误类住在叶子模块，状态修饰层要复用而不引入运行时环；这里继续转出，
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
   * 只负责拼装；状态修饰层（Architecture.md §7）由死亡管道在把上下文交给
   * 钩子之前统一套上，判词类 passive 则直接跳过醉/毒的拥有者。构建器
   * 不必也不应自己包装，免得套两层。
   */
  readonly buildContext: (player: Player) => PluginContext | Promise<PluginContext>;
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
  submit(intent: DeathIntent): Promise<DeathOutcome>;
}

/**
 * Creates the resolver for one game. The state is authoritative and mutated in
 * place behind the room's serial command queue; every submit re-reads the
 * target's record by seat, so a stale `PlayerRef` (its `alive` snapshot already
 * outdated) still resolves against the truth.
 */
export function createDeathResolver(
  state: GameState,
  deps: DeathResolverDeps,
): DeathResolver {
  // The innermost in-flight resolution. A submit that arrives while it is set
  // is a chain of that intent; only the room's serial queue may start a
  // top-level submission, so this stack never interleaves across commands.
  let active: ChainFrame | undefined;

  const submit = async (intent: DeathIntent): Promise<DeathOutcome> => {
    const parent = active;
    const frame = openChainFrame();
    active = frame;
    try {
      const target = findPlayer(state, intent.target.seat);
      if (!target) {
        throw new DeathPipelineError(`no player occupies seat ${intent.target.seat}`);
      }

      let preventedBy: readonly PreventedDeath[] = [];
      if (target.alive) {
        // Stage 1 runs unchanged for piercing intents — the consultation must
        // be indistinguishable from an honored immunity, or players could
        // tell a pierce apart. Stage 2 voids the verdict instead.
        const preventions = await collectPreventions(state, deps, intent);
        const verdict = arbitrateDeath(intent, preventions);
        if (verdict.kind === 'prevented') {
          preventedBy = verdict.preventions;
        } else {
          // Before stage 3, only the dying player's own `onWillDeath` may
          // replace the death. Protection (stage 1/2) has already won, so a
          // redirected death cannot fire on top of a save. Piercing intents
          // are unstoppable and are not consulted at all — the hook is
          // storyteller-visible only, so skipping it leaks nothing to players.
          const replacement = isPiercing(intent)
            ? null
            : await runWillDeath(state, deps, intent, target);
          if (replacement) {
            preventedBy = [replacement];
          } else if (applyDeath(target)) {
            // Stage 3. The snapshot reads alive: false — hooks observe the
            // death, not the dying.
            frame.deaths.push({ seat: target.seat, alive: false });
            // The game log's storyteller entry, tags and all (Logging.md
            // §2.3). Chains re-enter `submit`, so every link gets its own
            // entry in chronological order; the players' public death record
            // is a separate entry written by the announcement action at dawn,
            // not here — a night death must not leak to log readers early.
            appendLogEntry(state, {
              source: { actor: 'engine' },
              visibility: { scope: 'storyteller' },
              type: 'death',
              data: {
                seat: target.seat,
                tags: [...intent.tags],
                sourceSeat: intent.sourceSeat,
              },
            });
            // Stage 4; chains submitted here re-enter `submit` and land on
            // this frame via `absorbChain` as they complete.
            await runDeathTriggers(state, deps, intent, target);
          }
        }
      }

      // Stage 5: fold everything the frame recorded — chains resolved
      // recursively above, deaths in chronological order.
      const outcome = foldChainOutcome(frame, preventedBy);
      if (parent) {
        absorbChain(parent, { intent, outcome });
      }
      return outcome;
    } finally {
      active = parent;
    }
  };

  return { submit };
}
