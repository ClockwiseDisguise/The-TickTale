/**
 * Per-character state persisted by the host. Plugins narrow it by extending
 * this interface with their own fields.
 */
export interface PluginState {
  /** Remaining uses keyed by ability name for limited-use characters. */
  usesRemaining?: Record<string, number>;
  [key: string]: unknown;
}
