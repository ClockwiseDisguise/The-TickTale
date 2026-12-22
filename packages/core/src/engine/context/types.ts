import type { ContextOptions } from '../context.js';
import type { AbilityInstanceId } from '../../status/status-effects.js';

export interface InternalContextOptions extends ContextOptions {
  /** Incarnations whose initialization is waiting for this callback to return. */
  readonly setupDependencies?: ReadonlySet<AbilityInstanceId>;
}
