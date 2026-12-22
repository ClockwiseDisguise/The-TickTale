import { findPlayer, type GameState } from '../../domain/game-state.js';
import { isAliveForRules } from '../../domain/player.js';
import { statusOf } from '../../domain/status.js';
import type { PlayerRef } from '../../domain/player-ref.js';
import {
  announcementFactSchema,
  gameInformationSchema,
  recordGameEvent,
  type GameInformation,
} from '../../journal/index.js';
import { activeAbilityBindings, activeGrantedAbilities } from '../../plugin/ability-presence.js';
import { STORYTELLER_SEAT } from '../../plugin/granted-ability.js';
import type { StatusChangedEvent } from '../../plugin/hooks.js';
import type { CharacterRegistry } from '../../plugin/plugin-registry.js';
import type { PluginContext, SelfPlayerRef } from '../../plugin/plugin-context.js';
import type { ContextFactoryDeps } from '../context.js';
import type { BoundAbility, PlayerViews } from './ability.js';
import type { ActionScope } from './actions.js';
import {
  EngineContextError, type ContextBuilders, type ContextRuntime, type InternalContextOptions,
} from './runtime.js';

export interface DeliverySite {
  readonly state: GameState;
  readonly bound: Pick<BoundAbility, 'plugin' | 'ability'>;
  readonly views: Pick<PlayerViews, 'self' | 'presentationRole'>;
  readonly actions: Pick<ActionScope, 'emitTruth' | 'nextPresentation'>;
  readonly runtime: ContextRuntime;
  readonly deps: Pick<ContextFactoryDeps, 'beforeInformation' | 'onPublicAnnouncement'>;
  readonly allowsInformation: (seat: number, message: GameInformation) => boolean;
  readonly markWake: () => void;
  readonly isIdentityPending: (seat: number) => boolean;
}

export interface DeliverySection {
  deliver(recipientSeat: number, info: GameInformation, channel: 'ability' | 'setup', revealSource?: boolean): Promise<void>;
  inform: PluginContext['inform'];
  informAbilityPlayer: PluginContext['informAbilityPlayer'];
  informPlayer: PluginContext['informPlayer'];
  announce: PluginContext['announce'];
  announceLife: PluginContext['announceLife'];
}

export function buildDeliverySection(site: DeliverySite): DeliverySection {
  const { state, runtime, deps, allowsInformation, markWake, isIdentityPending } = site;
  const { plugin, ability } = site.bound;
  const { self, presentationRole } = site.views;
  const { emitTruth, nextPresentation } = site.actions;

  async function deliver(recipientSeat: number, info: GameInformation, channel: 'ability' | 'setup', revealSource = false): Promise<void> {
    const actualMessage = gameInformationSchema.parse(info);
    if (recipientSeat === STORYTELLER_SEAT) {
      emitTruth({
        type: 'ruling.made',
        abilityKey: runtime.activeAction?.key ?? 'information',
        role: ability.role,
        rule: 'storytellerInformation',
        answer: actualMessage,
      });
      return;
    }
    if (!findPlayer(state, recipientSeat)) {
      throw new EngineContextError(`no player occupies seat ${recipientSeat}`);
    }
    if (actualMessage.type === 'identity' && isIdentityPending(recipientSeat)) return;
    if (!allowsInformation(recipientSeat, actualMessage)) return;
    const presentation = nextPresentation();
    const actionId = presentation.actionId;
    const concealedIdentity = plugin?.concealedInformationSource === true;
    const lastIdentity = concealedIdentity ? [...state.journal.entries].reverse().find(entry => entry.event.type === 'information.received'
      && entry.event.recipientSeat === recipientSeat && entry.event.actualMessage.type === 'identity')?.event : undefined;
    const displayRole = concealedIdentity ? actualMessage.type === 'identity' ? actualMessage.role
      : lastIdentity?.type === 'information.received' && lastIdentity.actualMessage.type === 'identity' ? lastIdentity.actualMessage.role : undefined : presentationRole;
    if (channel === 'setup' && actualMessage.type === 'identity' && actionId) {
      const previous = [...state.journal.entries].reverse().find(entry => entry.event.type === 'information.received'
        && entry.event.recipientSeat === recipientSeat);
      if (previous?.actionId === actionId && previous.event.type === 'information.received'
        && JSON.stringify(previous.event.actualMessage) === JSON.stringify(actualMessage)) return;
    }
    if (deps.beforeInformation) await deps.beforeInformation(recipientSeat, actualMessage, actionId);
    if (channel === 'ability' && recipientSeat === self.seat) markWake();
    recordGameEvent(state, {
      audience: { kind: 'seat', seat: recipientSeat },
      ...(recipientSeat === self.seat ? { actorSeat: self.seat } : {}),
      actionId,
      presentation,
      event: {
        type: 'information.received',
        recipientSeat,
        ...((recipientSeat === self.seat || revealSource) && displayRole ? { displayRole } : {}),
        channel,
        actualMessage,
      },
    });
  }

  const inform: PluginContext['inform'] = async (info: GameInformation) => deliver(self.seat, info, 'ability');
  const informAbilityPlayer: PluginContext['informAbilityPlayer'] = async (target: PlayerRef, info: GameInformation, options?: { readonly revealSource?: boolean }) => deliver(target.seat, info, 'ability', options?.revealSource);
  const announce: PluginContext['announce'] = async (text, fact) => {
    const entry = recordGameEvent(state, { audience: { kind: 'public' }, event: {
      type: 'ability.announced', text, ...(fact ? { fact: announcementFactSchema.parse(fact) } : {}),
    } });
    deps.onPublicAnnouncement?.(entry);
  };
  const announceLife: PluginContext['announceLife'] = async target => {
    const player = findPlayer(state, target.seat);
    if (!player) throw new EngineContextError('unknown life announcement target');
    const latest = state.journal.entries.findLast(entry => entry.audience.kind === 'public'
      && entry.event.type === 'life.announced' && entry.event.seat === player.seat)?.event;
    const alive = isAliveForRules(player);
    if (latest?.type === 'life.announced' && latest.alive === alive) return;
    const entry = recordGameEvent(state, { audience: { kind: 'public' }, event: { type: 'life.announced', seat: player.seat, alive, atDawn: false } });
    deps.onPublicAnnouncement?.(entry);
  };
  const informPlayer: PluginContext['informPlayer'] = async (target: PlayerRef, info: GameInformation) => deliver(target.seat, info, 'setup');

  return { deliver, inform, informAbilityPlayer, informPlayer, announce, announceLife };
}

interface NotificationRuntimeDeps {
  readonly state: GameState;
  readonly registry: CharacterRegistry;
  readonly contextBuilders: (options?: InternalContextOptions) => ContextBuilders;
}

export interface NotificationRuntime {
  notifyStatus(event: StatusChangedEvent, options?: InternalContextOptions): Promise<void>;
  scopedStatus(options?: InternalContextOptions): ((event: StatusChangedEvent) => Promise<void>) | undefined;
  markWake(self: SelfPlayerRef): void;
  expectedNightWakes(): readonly number[];
  informationPolicy(): PluginContext['informationPolicy'];
  allowsInformation(seat: number, message: GameInformation): boolean;
}

export function createNotificationRuntime(deps: NotificationRuntimeDeps): NotificationRuntime {
  const { state, registry, contextBuilders } = deps;
  const defaults = contextBuilders();
  const { buildContext, buildGrantedContext } = defaults;

  const notifyStatus = async (event: StatusChangedEvent, options?: InternalContextOptions) => {
    for (const entry of activeAbilityBindings(state, registry, contextBuilders(options), { includePlayer: () => true })) {
      const hook = entry.plugin.hooks.onStatusChanged;
      if (!hook) continue;
      const target = findPlayer(state, event.player.seat)!;
      await hook(entry.buildContext(), Object.freeze({
        ...event,
        player: Object.freeze({ seat: target.seat, alive: target.alive }),
        after: Object.freeze(statusOf(target)),
      }));
    }
  };
  const scopedStatus = (options?: InternalContextOptions) => options?.setupDependencies?.size
    ? (event: StatusChangedEvent) => notifyStatus(event, options) : undefined;

  function allowsInformation(seat: number, message: GameInformation): boolean {
    const player = findPlayer(state, seat);
    if (!player) return false;
    if (registry.get(player.role)?.informationReception?.(buildContext(player), message) === false) return false;
    return activeGrantedAbilities(state, registry, { seat }).every(grant => grant.mode !== 'actual'
      || registry.get(grant.role)?.informationReception?.(buildGrantedContext(grant), message) !== false);
  }

  const markWake = (self: SelfPlayerRef) => {
    if (self.seat === STORYTELLER_SEAT || state.phase !== 'night') return;
    const awakened = state.nightAwakened ??= [];
    if (awakened.includes(self.seat)) return;
    awakened.push(self.seat);
    const informed = new Set<number>();
    for (const entry of activeAbilityBindings(state, registry, defaults)) {
      const observer = entry.seat;
      if (observer <= 0 || observer === self.seat || informed.has(observer)
        || !entry.plugin.hooks.passive?.observesNightWakes?.(entry.buildContext())) continue;
      informed.add(observer);
      if (self.alignment === 'evil' && !awakened.includes(observer)) awakened.push(observer);
      recordGameEvent(state, {
        audience: { kind: 'seat', seat: observer }, actorSeat: observer,
        event: { type: 'information.received', recipientSeat: observer, displayRole: entry.plugin.id,
          channel: 'ability', actualMessage: { type: 'nightWake', seat: self.seat } },
      });
    }
  };

  function informationPolicy(): PluginContext['informationPolicy'] {
    let falseTownsfolk = false;
    for (const entry of activeAbilityBindings(state, registry, defaults)) {
      if (entry.plugin.hooks.passive?.informationPolicy?.(entry.buildContext())?.falseTownsfolk) falseTownsfolk = true;
    }
    return Object.freeze({ falseTownsfolk });
  }

  function expectedNightWakes(): readonly number[] {
    return Object.freeze([...new Set(
      activeAbilityBindings(state, registry, defaults)
        .filter(entry => entry.seat > 0 && entry.plugin.hooks.passive?.expectedNightWake?.(entry.buildContext()))
        .map(entry => entry.seat),
    )]);
  }

  return { notifyStatus, scopedStatus, allowsInformation, markWake, informationPolicy, expectedNightWakes };
}
