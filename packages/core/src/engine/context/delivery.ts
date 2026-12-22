import type { ActionPresentationRef } from '../../action/presentation.js';
import { findPlayer, type GameState } from '../../domain/game-state.js';
import { isAliveForRules } from '../../domain/player.js';
import type { PlayerRef } from '../../domain/player-ref.js';
import type { RoleId } from '../../domain/role.js';
import {
  announcementFactSchema,
  gameInformationSchema,
  recordGameEvent,
  type GameInformation,
  type JournalEvent,
} from '../../journal/index.js';
import type { CharacterPlugin } from '../../plugin/character-plugin.js';
import { STORYTELLER_SEAT } from '../../plugin/granted-ability.js';
import type { PluginContext, SelfPlayerRef } from '../../plugin/plugin-context.js';
import type { ContextFactoryDeps } from '../context.js';
import { EngineContextError } from './errors.js';
import type { ContextRuntime } from './runtime.js';

export interface DeliverySite {
  readonly state: GameState;
  readonly self: SelfPlayerRef;
  readonly plugin: CharacterPlugin | undefined;
  readonly presentationRole: RoleId;
  readonly ability: PluginContext['ability'];
  readonly runtime: ContextRuntime;
  readonly deps: Pick<ContextFactoryDeps, 'beforeInformation' | 'onPublicAnnouncement'>;
  readonly emitTruth: (event: JournalEvent, presentation?: ActionPresentationRef) => void;
  readonly nextPresentation: () => ActionPresentationRef;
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
  const { state, self, plugin, presentationRole, ability, runtime, deps, emitTruth, nextPresentation, allowsInformation, markWake, isIdentityPending } = site;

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
