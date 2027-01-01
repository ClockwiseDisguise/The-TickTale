import type { DeathOutcome } from '../death/death-outcome.js';
import type { DeathIntent, DeathTag } from '../death/death-intent.js';
import type { Alignment, Team } from '../domain/alignment.js';
import type { Phase } from '../domain/phase.js';
import type { GameInformation, JournalEvent } from '../journal/index.js';
import type { PlayerStatus } from '../domain/status.js';
import type { Role, RoleId } from '../domain/role.js';
import type { NightControl } from '../night/night-control.js';
import type { PlayerRef } from '../domain/player-ref.js';
import type { RegistrationContext } from '../registration/registration-context.js';
import type { RandomSource } from '../ports/random-source.js';
import type { Storyteller } from '../ports/storyteller.js';
import type { DeepReadonly, PluginState } from './plugin-state.js';
import type { AbilityInstanceId, EffectReader, PluginUpdateDraft } from '../status/status-effects.js';
import type { RoleMutation, RoleBatchOptions } from '../rules/role-change.js';
import type { PlayerKnownIdentity } from '../view/player-view.js';
import type { ChoicePresentation } from '../action/presentation.js';
/** Trusted code reads the owner's true identity and status, never player perception. */
export type SelfPlayerRef = PlayerRef & {
    readonly actualAlive?: boolean;
    readonly role: RoleId;
    readonly team: Team;
    readonly alignment: Alignment;
    readonly status: PlayerStatus;
};
/** Immutable truthful snapshot for trusted character code, never a player DTO. */
export type PluginPlayer = SelfPlayerRef;
export interface PluginAbility {
    readonly rootInstanceId?: AbilityInstanceId;
    readonly impairments?: readonly import('../status/status-effects.js').StatusEffect[];
    readonly disabledBy?: readonly import('../status/status-effects.js').AbilityIdentity[];
    /** Seats retaining this dead player's ability, even while temporarily impaired. */
    readonly retentionSources?: readonly number[];
    /** A working retention, distinct from a role's own post-death triggers. */
    readonly retained?: boolean;
    readonly nightWakeSuppressed?: boolean;
    readonly active: boolean;
    readonly instanceId: AbilityInstanceId;
    readonly role: RoleId;
    readonly mode: 'actual' | 'simulated';
    /** Whether this ability instance is impaired under its impairment policy (simulated, or drunk/poisoned). */
    readonly impaired?: boolean;
}
export interface ChoosePlayerOptions extends ChoicePresentation {
    readonly choicePurpose?: string;
    readonly bypassRedirect?: boolean;
    /** Server-only observer gate after the accepted receipt. Returning false keeps the chosen targets. */
    readonly onChosenWhen?: (targets: readonly PlayerRef[]) => boolean | Promise<boolean>;
    readonly prompt: string;
    readonly candidates: readonly PlayerRef[];
}
export interface ChoosePlayersOptions extends ChoosePlayerOptions {
    readonly count: number;
    /** Inclusive lower bound for an up-to-N selection. Omit for exact counts. */
    readonly minCount?: number;
}
export interface ChooseRoleOptions extends ChoicePresentation {
    readonly prompt: string;
    readonly candidates: readonly Role[];
}
/**
 * 玩家做能力选择的操作面。
 *
 * 宿主照常提供选择操作；角色根据真实状态决定是否要求选择，以及如何处理
 * 醉酒、中毒或模拟能力的后续效果。
 */
export interface ChooseContext {
    /** Recover the accepted seat from a resolved target for receipts and repeat limits. */
    original?(target: PlayerRef): PlayerRef;
    /** Choose one complete set of distinct roles, or pass. */
    roleSet?(options: ChooseRoleOptions, sets: NonNullable<import('../storyteller/decision-point.js').ChooseRoleQuestion['roleSets']>): Promise<readonly Role[]>;
    /** Ordered, distinct player/role pairs. Older providers may return just the seats. */
    assignRoles?(players: ChoosePlayersOptions, rolesFor: (target: PlayerRef) => readonly Role[]):
      Promise<{ targets: readonly PlayerRef[]; roles?: readonly Role[] }>;
    /** Independent choices can share one prompt. Legacy providers may answer in two steps. */
    playerAndRole?(player: ChoosePlayerOptions, role: ChooseRoleOptions): Promise<{ target: PlayerRef; role: Role }>;
    player(options: ChoosePlayerOptions & {
        readonly optional: true;
    }): Promise<PlayerRef | undefined>;
    player(options: ChoosePlayerOptions): Promise<PlayerRef>;
    players(options: ChoosePlayersOptions & {
        readonly optional: true;
    }): Promise<readonly PlayerRef[] | undefined>;
    players(options: ChoosePlayersOptions): Promise<readonly PlayerRef[]>;
    role(options: ChooseRoleOptions & {
        readonly optional: true;
    }): Promise<Role | undefined>;
    role(options: ChooseRoleOptions): Promise<Role>;
}
export interface KillOptions {
    /** Apply protection against Demon effects without attributing the kill to a Demon. */
    readonly demonEffect?: boolean;
    /** Keep only this target's death secret. Redirected kills do not inherit this. */
    readonly secret?: boolean;
    /** Track an ability-dependent registration independently from public visibility. */
    readonly concealWhileActive?: boolean;
    /** A delegated player's attack does not inherit the host Demon's attack tags. */
    readonly delegatedAttack?: boolean;
    readonly beforeLethal?: () => Promise<void>;
    readonly onDeathCommitted?: DeathIntent['onDeathCommitted'];
    readonly replaceLethal?: () => Promise<void | false>;
    /**
     * 额外的死亡标签。是谁动的手，宿主默认标成提交者自己。
     * 比如处决致死，就这样请求：`kill(target, { tags: ['execution'] })`。
     */
    readonly tags?: readonly DeathTag[];
    /**
     * 覆盖这次死亡的来源座位。默认由宿主填 `ctx.self.seat`；
     * 代死/转嫁类能力（镇长）要把死亡仍归因于原来源时，显式传原意图的
     * `sourceSeat`。不给 null 的入口——「没有玩家来源」只属于引擎/说书人
     * 直接下刀那条路。
     */
    readonly sourceSeat?: number;
    readonly originActionId?: string;
    /** Host whose death caused this linked death. Truth journal only. */
    readonly hostSeat?: number;
}
export type ActionResolution = Omit<Extract<JournalEvent, {
    type: 'action.resolved';
}>, 'type' | 'abilityKey' | 'role'>;
type WithoutAbility<T> = T extends unknown ? Omit<T, 'abilityKey' | 'role'> : never;
export type ActionRule = WithoutAbility<Extract<JournalEvent, {
    type: 'ruling.made' | 'setup.applied' | 'rule.applied' | 'information.rulingRecorded';
}>>;
export interface ActionContext {
    readonly id: string | undefined;
    run<T>(key: string, operation: () => Promise<T>, options?: {
        parentActionId?: string;
    }): Promise<T>;
    resolve(result: ActionResolution): void;
    rule(rule: ActionRule): void;
    state(change: {
        key: 'protection' | 'master';
        targetSeat: number;
        state: 'active' | 'ended';
    }): void;
}
export interface PluginContext<S extends PluginState = PluginState> {
    /** Table operations keep seat identities intact. The engine journals public token changes. */
    readonly table?: {
      readonly fabled: readonly string[];
      readonly rules: readonly string[];
      /** A later occupant at the same seat must not inherit an earlier player's private choices. */
      entry(seat: number): number;
      votes(target: PlayerRef): number;
      donateVote(from: PlayerRef, to: PlayerRef): boolean;
      restoreVotes(): void;
      swap(first: PlayerRef, second: PlayerRef): void;
    };
    character(role: RoleId): import('./character-plugin.js').CharacterPlugin | undefined;
    /** Available for cross-script choices. The script comes first in its public order. */
    readonly abilityCandidates?: readonly RoleId[];
    silenceAbility(target: PlayerRef, options?: { readonly untilDeparture?: boolean; readonly permanent?: boolean; readonly teams?: readonly Team[] }): Promise<void>;
    releaseSilencedAbilities(): Promise<void>;
    readonly interactions: import('../interactions/types.js').InteractionContext;
    abilityInstanceIdFor(target: PlayerRef): string;
    abilitySpent?(target: PlayerRef): boolean;
    readonly attack: { record(declaration: import('../interactions/types.js').AttackDeclaration): void };
    chooseFor(target: PlayerRef): ChooseContext;
    retainAbility(target: PlayerRef, allowedTeams?: readonly Team[], options?: {untilDusk?:boolean; persistAfterSourceDeath?:boolean}): Promise<void>;
    releaseRetainedAbility(target: PlayerRef): Promise<void>;
    /** Read-only snapshot of active and persisted granted abilities in this game. */
    readonly grantedAbilities?: readonly import('./granted-ability.js').GrantedAbility[];
    /** Grant an independent runtime ability instance to a seat (or STORYTELLER_SEAT = 0). */
    grantAbility?(input: import('./granted-ability.js').GrantAbilityInput): Promise<import('./granted-ability.js').GrantedAbility>;
    /** Revoke a previously granted ability instance, triggering its `onAbilityLost`. */
    revokeAbility?(id: AbilityInstanceId, reason?: import('./hooks.js').AbilityLostReason): Promise<void>;
    readonly gameFlags: { get(key: string): import('../domain/json.js').JsonValue | undefined; set(key: string, value: import('../domain/json.js').JsonValue): Promise<void> };
    readonly nightDeathPolicy: { activate(): Promise<void>; resolve(): Promise<void> };
    readonly informationPolicy: { readonly falseTownsfolk: boolean };
    /** 被动自身能力确实唤醒本席时显式记账；外部告知不能调用。 */
    awakenSelf(): void;
    readonly publiclyAlive: readonly number[];
    changeAlignment(target: PlayerRef, alignment: Alignment): Promise<void>;
    appearDead(): Promise<void>;
    readonly history: {
      readonly redirectedActors: readonly number[];
      readonly nightInteractions: readonly { readonly actor: number; readonly target: number; readonly alignment: Alignment; readonly kind: 'choice' | 'effect' }[];
      readonly attacks: readonly import('../interactions/types.js').AttackRecord[];
      readonly nominations: readonly { readonly day: number; readonly phase: Phase; readonly seat: number; readonly role: RoleId; readonly team: Team }[];
      readonly votes: readonly { readonly day: number; readonly phase: Phase; readonly seats: readonly number[]; readonly roles: readonly RoleId[]; readonly teams: readonly Team[] }[];
      readonly executions: readonly { readonly day: number; readonly phase: Phase; readonly seat: number }[];
      readonly resolutions: readonly { readonly actionId?:string; readonly targetSeat?: number; readonly deathOutcome?: 'killed'|'prevented'|'noChange'; readonly day: number; readonly phase: Phase; readonly actor: number; readonly role: RoleId; readonly sourceRole?: RoleId; readonly abilityInstanceId?: string; readonly abilityLineage?: readonly import('../interactions/types.js').AbilityLineageEntry[]; readonly mode: 'actual'|'simulated'; readonly outcome: string; readonly reason?: string; readonly referenceMessage?: DeepReadonly<GameInformation>; readonly actualMessage?: DeepReadonly<GameInformation> }[];
      readonly deaths: readonly { readonly day: number; readonly phase: Phase; readonly seat: number; readonly role: RoleId; readonly team: Team; readonly tags: readonly DeathTag[] }[];
      readonly claims: readonly { readonly day: number; readonly phase: Phase; readonly seat: number; readonly claim: DeepReadonly<Extract<JournalEvent, { type: 'public.claim' }>['claim']> }[];
    };
    abilityProviders(role: RoleId): readonly PluginPlayer[];
    /** Pure instance-aware query, including silence, lifetime and the binding's impairment policy. */
    abilityIsEffective(target: PlayerRef, role: RoleId, rootInstanceId?: string): boolean;
    readonly systems: { request(systemId: string, key: string, night: number): void };
    readonly clock: { readonly phase: Phase; readonly dayNumber: number; readonly nightNumber: number };
    readonly nightAwakened: readonly number[];
    readonly nightExpectedAwakened: readonly number[];
    readonly self: SelfPlayerRef;
    /** Fresh immutable truthful snapshots, including dead players, in seat order. */
    readonly players: readonly PluginPlayer[];
    readonly ability: PluginAbility;
    /** Rebind real operations to a simulated ability and nested private memory. */
    simulate(role: RoleId, statePath: readonly string[]): PluginContext;
    readonly preview: {
      identityMayRegister(target: PlayerRef): boolean;
      effect(target: PlayerRef, kind: 'drunk' | 'poisoned'): { protected: boolean };
      death(target: PlayerRef, options?: KillOptions): Promise<import('../death/death-preview.js').DeathPreview>;
    };
    readonly effects: EffectReader;
    readonly scriptRoles: readonly {
        readonly id: RoleId;
        readonly team: Team;
    }[];
    /**
     * Commit private memory and effects atomically with a synchronous callback.
     * The outermost update waits for reactions. Within a status reaction, a nested
     * update commits immediately and its notifications queue until the observer returns.
     */
    update(edit: (draft: PluginUpdateDraft<S>) => void): Promise<void>;
    /** Explicit registration queries; truthful reads use self and players. */
    readonly registration: RegistrationContext;
    /** Check a new non-choice influence before applying it. */
    interceptInfluence?(targets: readonly PlayerRef[], deathTrigger?: boolean): Promise<boolean>;
    /** Apply player reactions for an explicitly selected role with an in-play holder. */
    observeSelection?(targets: readonly PlayerRef[]): Promise<void>;
    /** 说书人服务（ports/storyteller.ts）：插件经 decide() 显式让出裁定权。 */
    readonly storyteller: Storyteller;
    readonly random: RandomSource;
    readonly state: DeepReadonly<S>;
    /**
     * 房间层在开局前定下的本座准备期选择（`setup.requirements` 的值）。
     * 只读本座；没有预选时为空对象，由 `onSetup` 回退到说书人现场提问。
     */
    readonly setup: {
        readonly initialOutsiderCount: number;
        readonly choices: Readonly<Record<string, RoleId>>;
    };
    readonly choose: ChooseContext;
    collectChoices(request: import('../action/group-choice.js').GroupChoiceRequest): Promise<ReadonlyMap<number, import('../domain/json.js').JsonValue | undefined>>;
    /** Explicit checkpoint between sequential effects; true means the action must stop. */
    checkWin(): Promise<boolean>;
    demons(): readonly PluginPlayer[];
    demonHolder(): PlayerRef | undefined;
    /** Latest identity actually delivered to this seat. Never falls back to mechanical truth. */
    knownIdentityFor(target: PlayerRef): PlayerKnownIdentity | undefined;
    setDemonHolder(seat: number | null): void;
    /** Real night scheduling operations; characters explicitly enforce impairment. */
    readonly night: NightControl;
    readonly action: ActionContext;
    inform(info: GameInformation): Promise<void>;
    /** Third-party ability output; the recipient is not waking due to their own ability. */
    informAbilityPlayer(target: PlayerRef, info: GameInformation, options?: { readonly revealSource?: boolean }): Promise<void>;
    /** Public ability notice with no hidden source or target metadata. */
    announce(text: string, fact?: {readonly key: string; readonly seat: number; readonly value: import('../domain/json.js').JsonValue}): Promise<void>;
    effectsFor(target: PlayerRef): readonly import('../status/status-effects.js').StatusEffect[];
    triggerAbility(target: PlayerRef, role: RoleId, event: import('./hooks.js').AbilityTriggeredEvent, rootInstanceId?: string): Promise<void>;
    /** Publish the target's actual life state without revealing identity. */
    announceLife(target: PlayerRef): Promise<void>;
    /** 开局认知/互认通知，按目标私密送达；不属于会被醉毒篡改的能力输出。 */
    informPlayer(target: PlayerRef, info: GameInformation): Promise<void>;
    kill(target: PlayerRef, options?: KillOptions): Promise<DeathOutcome>;
    /** Apply protection per target, then run death hooks after all hits have landed. */
    killTogether(targets: readonly PlayerRef[]): Promise<boolean>;
    /**
     * 把一名已死亡的玩家复活。目标本来就活着时当无事发生。
     *
     * 夜晚里复活后，宿主会经 `ctx.night.awaken` 把目标今晚还没到的角色
     * 动作补回行动表；时段已经过去就当晚不补，从下一晚起正常行动。
     */
    revive(target: PlayerRef): Promise<void>;
    /**
     * 把一名玩家换成另一个角色（Architecture.md §4「换角色的宿主入口」）。
     *
     * 宿主经 `changePlayerRole` 落实：先用旧角色的上下文跑旧插件的
     * `onAbilityLost`（`reason: 'roleChange'`），再改写 `Player.role`，
     * 最后在夜晚里按新角色补排今晚还没到的行动。按座位一份的插件状态
     * 沿用，不随角色重开（Architecture.md §11-2）。
     *
     * 谁有资格换、换成什么由调用方插件自己判断（信任模型与 `kill` 一致）。
     * 空座位与未注册的角色照常抛 `RoleChangeError`；插件自己判断能力是否生效。
     */
    changeRole(target: PlayerRef, role: RoleId): Promise<PlayerKnownIdentity | void>;
    /** True only while the first night's deferred allocation hook is running. */
    readonly inPreSetup: boolean;
    /** Returns final perceptions for delivery. A setup callback asking for an identity whose
     * own setup is waiting on that callback omits that still-undetermined seat. */
    changeRoles(mutations: readonly RoleMutation[], options?: RoleBatchOptions): Promise<ReadonlyMap<number, PlayerKnownIdentity>>;
}
