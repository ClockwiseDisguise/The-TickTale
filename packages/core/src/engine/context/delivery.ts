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
import { activeAbilityBindings, activeGrantedAbilities, type AbilityContextBuilders } from '../../plugin/ability-presence.js';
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
  readonly bound: Pick<BoundAbility, 'plugin' | 'ability' | 'mask'>;
  readonly views: Pick<PlayerViews, 'self' | 'presentationRole'>;
  readonly actions: Pick<ActionScope, 'emitTruth' | 'nextPresentation'>;
  readonly runtime: ContextRuntime;
  readonly deps: Pick<ContextFactoryDeps, 'beforeInformation' | 'onPublicAnnouncement'>;
  readonly allowsInformation: (seat: number, message: GameInformation) => boolean;
  readonly markWake: () => void;
  readonly markRecipientWake: (seat: number) => void;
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
  const { plugin, ability, mask } = site.bound;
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
    const concealedIdentity = !mask && plugin?.concealedInformationSource === true;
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
    // Mask before any delivery, including the in-person handoff and reconnect buffer.
    // The unmodified receipt is only available to the storyteller.
    const receipt = mask
      ? gameInformationSchema.parse(mask.information(actualMessage, ability.role, recipientSeat === self.seat)) : actualMessage;
    if (mask) emitTruth({
      type: 'ruling.made', abilityKey: runtime.activeAction?.key ?? 'information', role: ability.role,
      rule: 'storytellerInformation', answer: actualMessage,
    });
    if (deps.beforeInformation) await deps.beforeInformation(recipientSeat, receipt, actionId);
    // A notification that the player cannot act isn't a use of their ability.
    if (actualMessage.type !== 'abilityState' && actualMessage.type !== 'preacherChosen') {
      if (channel === 'ability' && recipientSeat === self.seat) markWake();
      else site.markRecipientWake(recipientSeat);
    }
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
        actualMessage: receipt,
      },
    });
  }

  const inform: PluginContext['inform'] = async (info: GameInformation) => deliver(self.seat, info, 'ability');
  const informAbilityPlayer: PluginContext['informAbilityPlayer'] = async (target: PlayerRef, info: GameInformation, options?: { readonly revealSource?: boolean }) => deliver(target.seat, info, 'ability', options?.revealSource);
  const announce: PluginContext['announce'] = async (text, fact) => {
    const key = mask && fact ? mask.factKey?.(fact.key) : fact?.key;
    const entry = recordGameEvent(state, { audience: { kind: 'public' }, event: {
      type: 'ability.announced', text: mask ? mask.announcement(text, ability.role, self.seat) : text,
      ...(fact && key ? { fact: announcementFactSchema.parse({ ...fact, key }) } : {}),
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
  readonly manualNightObservation?: boolean;
}

export interface NotificationRuntime {
  notifyStatus(event: StatusChangedEvent, options?: InternalContextOptions): Promise<void>;
  scopedStatus(options?: InternalContextOptions): ((event: StatusChangedEvent) => Promise<void>) | undefined;
  markWake(self: SelfPlayerRef): void;
  markRecipientWake(seat: number): void;
  expectedNightWakes(): readonly number[];
  informationPolicy(): PluginContext['informationPolicy'];
  allowsInformation(seat: number, message: GameInformation): boolean;
}

/** Includes granted and retained abilities, subject to their actual presence and impairment. */
export function nightObservers(state: GameState, registry: CharacterRegistry, contexts: AbilityContextBuilders<PluginContext>) {
  const observers = new Map<number, string>();
  if (state.phase !== 'night') return observers;
  for (const entry of activeAbilityBindings(state, registry, contexts)) {
    if (entry.seat > 0 && !observers.has(entry.seat)
      && entry.plugin.hooks.passive?.observesNightWakes?.(entry.buildContext())) {
      observers.set(entry.seat, entry.grant?.maskedBy ?? entry.plugin.id);
    }
  }
  return observers;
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

  // Receiving another character's information doesn't count as the recipient's
  // own ability wake. It can still cause a mandatory co-wake for an observer.
  const markRecipientWake = (seat: number) => {
    if (state.phase !== 'night' || findPlayer(state, seat)?.alignment !== 'evil') return;
    const awakened = state.nightAwakened ??= [];
    for (const [observer, role] of nightObservers(state, registry, defaults)) {
      if (observer === seat) continue;
      if (!awakened.includes(observer)) awakened.push(observer);
      // Simulations present the wake itself, never a second information card.
      if (deps.manualNightObservation) continue;
      recordGameEvent(state, {
        audience: { kind: 'seat', seat: observer }, actorSeat: observer,
        event: { type: 'information.received', recipientSeat: observer, displayRole: role,
          channel: 'ability', actualMessage: { type: 'nightWake', seat } },
      });
    }
  };
  const markWake = (self: SelfPlayerRef) => {
    if (self.seat === STORYTELLER_SEAT || state.phase !== 'night') return;
    const awakened = state.nightAwakened ??= [];
    if (awakened.includes(self.seat)) return;
    awakened.push(self.seat);
    markRecipientWake(self.seat);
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

  return { notifyStatus, scopedStatus, allowsInformation, markWake, markRecipientWake, informationPolicy, expectedNightWakes };
}
