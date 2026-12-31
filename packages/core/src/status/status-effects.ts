import type { Brand } from '../domain/ids.js';
import type { RoleId } from '../domain/role.js';
import type { Malady } from '../domain/status.js';
import type { PlayerRef } from '../domain/player-ref.js';
import type { PluginState } from '../plugin/plugin-state.js';

export type EffectId = Brand<string, 'EffectId'>;
export type AbilityInstanceId = Brand<string, 'AbilityInstanceId'>;

export interface AbilityIdentity {
  readonly originActionId?: string;
  readonly instanceId: AbilityInstanceId;
  readonly seat: number;
  readonly role: RoleId;
}

export interface EffectSuspension {
  readonly by: AbilityInstanceId;
  readonly reason: string;
}

export type EffectTag = 'demon-ability';

/** Non-death harmful effect, with provenance supplied by the host ability. */
export interface EffectIntent {
  readonly suspensions?: readonly EffectSuspension[];
  readonly target: PlayerRef;
  readonly kind: Malady;
  readonly source: AbilityIdentity;
  readonly tags: readonly EffectTag[];
}

export interface StatusEffect {
  /** When set, this malady belongs only to the named runtime ability instance. */
  readonly abilityScope?: AbilityInstanceId;
  readonly id: EffectId;
  readonly kind: Malady;
  readonly target: number;
  readonly source: AbilityIdentity & { readonly key?: string };
  readonly tags: readonly EffectTag[];
  readonly state: 'active' | 'suspended' | 'ended';
  readonly suspensions: readonly EffectSuspension[];
}

export interface CreateStatusEffect {
  readonly target: number | PlayerRef;
  readonly kind: Malady;
  readonly key?: string;
}

export interface SuspensionReason {
  /** Defaults to the ability editing the transaction. */
  readonly by?: AbilityInstanceId;
  readonly reason: string;
}

export interface EffectReader {
  get(id: EffectId): StatusEffect | undefined;
}

export interface EffectDraft extends EffectReader {
  create(input: CreateStatusEffect): EffectId;
  suspend(id: EffectId, reason: SuspensionReason): void;
  resume(id: EffectId, reason: SuspensionReason): void;
  end(id: EffectId): void;
  /** Terminally end matching effects together. */
  purify(target: number | PlayerRef, kind?: Malady): void;
}

export interface PluginUpdateDraft<S extends PluginState = PluginState> {
  readonly state: S;
  readonly effects: EffectDraft;
}
