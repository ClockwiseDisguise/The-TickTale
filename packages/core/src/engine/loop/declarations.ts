import {
  getActualDayAbility, invitedGuess, isGuestGuess, isPubliclyAlive, resolveDayDeclaration, resolveDayPrivateVisit,
} from '../../day/abilities.js';
import type { DeclarationRegistrationAnswer } from '../../day/ability-types.js';
import { createDayBus } from '../../day/day-bus.js';
import type { DeclarationRegistration } from '../../day/declaration-review.js';
import { submitPublicClaim, validatePublicClaim, type PublicClaimRequest } from '../../day/public-claim.js';
import { findPlayer } from '../../domain/game-state.js';
import { isAliveForRules } from '../../domain/player.js';
import { recordGameEvent } from '../../journal/index.js';
import { activeAbilityBindings } from '../../plugin/ability-presence.js';
import type { GrantedAbility } from '../../plugin/granted-ability.js';
import type { PluginContext } from '../../plugin/plugin-context.js';
import type { RegistrationPlan } from '../../registration/registration-context.js';
import type { PrivateVisitRequest } from '../command.js';
import type { GameLoopDeps } from '../game-loop.js';
import { GameLoopError, type GameLoopResult, type LoopLifecycle } from './lifecycle.js';

type DeclarationDeps = Pick<GameLoopDeps, 'state' | 'registry' | 'contexts' | 'scriptRoles'>;

export function createDeclarationCommands(deps: DeclarationDeps, lifecycle: LoopLifecycle) {
  const { state, registry, contexts } = deps;
  const { assertRunningDay, result, completedIntent, completeIntent, checkpoint, announcePublicLifecycle } = lifecycle;

  // The approved context is consumed by the actor's first callback only. The bus itself serves all day events.
  let declarationContext: { seat: number; context: PluginContext } | undefined;
  const bus = createDayBus(state, {
    registry,
    buildContext: player => {
      if (declarationContext?.seat === player.seat) {
        const context = declarationContext.context;
        declarationContext = undefined;
        return context;
      }
      return contexts.buildContext(player);
    },
    ...(contexts.buildGrantedContext ? { buildGrantedContext: (grant: GrantedAbility) => contexts.buildGrantedContext!(grant) } : {}),
  });

  const declarationApprovals = new Map<string, {
    signature: string;
    statementTruth?: boolean;
    registration?: DeclarationRegistration;
  }>();
  const declarationReviews = new Map<string, { claim: string; registration: DeclarationRegistration }>();
  const declarationPreparations = new Map<string, object>();
  const approvalKey = (request: PublicClaimRequest) => `${state.dayNumber}:${request.player}:${request.intentId ?? ''}`;
  const approvalSignature = (request: PublicClaimRequest) => {
    const player = findPlayer(state, request.player);
    return JSON.stringify([request.claim, player?.role, player?.alignment, player?.status.ability?.incarnation ?? 1]);
  };

  const prepareDeclarationReview = (request: PublicClaimRequest): Promise<RegistrationPlan> | undefined => {
    assertRunningDay('publicClaim');
    validatePublicClaim(state, request, registry);
    const player = findPlayer(state, request.player)!;
    const ctx = contexts.buildContext(player);
    const definition = resolveDayDeclaration(registry, request.claim);
    const review = definition.registrationReview?.(ctx, request.claim, getActualDayAbility(ctx, registry, definition.id));
    if (!review?.reads.length) return;
    if (!request.intentId) throw new GameLoopError('review requires declaration intentId');
    const claim = JSON.stringify(request.claim);
    const preparation = {};
    declarationPreparations.set(approvalKey(request), preparation);
    return contexts.prepareDeclarationRegistration(player, review).then(reservation => {
      if (declarationPreparations.get(approvalKey(request)) === preparation) {
        declarationReviews.set(approvalKey(request), { claim, registration: reservation });
        declarationPreparations.delete(approvalKey(request));
      }
      return reservation.plan;
    });
  };

  const cancelDeclarationReview = (request: PublicClaimRequest): void => {
    declarationReviews.delete(approvalKey(request));
    declarationPreparations.delete(approvalKey(request));
  };

  const approveDeclaration = (
    request: PublicClaimRequest, answer?: DeclarationRegistrationAnswer, statementTruth?: boolean,
  ): void => {
    assertRunningDay('publicClaim');
    validatePublicClaim(state, request, registry);
    if (!request.intentId) throw new GameLoopError('approval requires declaration intentId');
    if (statementTruth !== undefined && (typeof statementTruth !== 'boolean' || !resolveDayDeclaration(registry, request.claim).statementRuling)) {
      throw new GameLoopError('unexpected declaration ruling');
    }
    const prepared = declarationReviews.get(approvalKey(request));
    if (prepared && prepared.claim !== JSON.stringify(request.claim)) throw new GameLoopError('declaration review does not match the approved claim');
    const registration = prepared?.registration;
    if (!!registration !== !!answer) throw new GameLoopError('declaration registration answer required only for the prepared review');
    if (registration && answer) registration.approve(answer);
    declarationReviews.delete(approvalKey(request));
    declarationApprovals.set(approvalKey(request), {
      signature: approvalSignature(request), statementTruth, ...(registration ? { registration } : {}),
    });
  };

  const publicClaim = async (request: PublicClaimRequest): Promise<GameLoopResult> => {
    assertRunningDay('publicClaim');
    if (state.dayState.dayEnded) throw new GameLoopError('cannot declare after the day has ended');
    const claim = request.claim;
    const definition = resolveDayDeclaration(registry, claim);
    const proposed = definition.presentation?.(claim);
    const intentId = request.intentId ?? ('intentId' in claim ? claim.intentId : undefined) ?? proposed?.intentId;
    const presentation = proposed ? { ...proposed, intentId: intentId! } : undefined;
    const key = intentId ? `dayDeclaration:${request.player}:${intentId}` : undefined;
    const signature = JSON.stringify({ action: definition.id, claim });
    if (key && completedIntent(key, signature)) return result();
    validatePublicClaim(state, request, registry);
    if (presentation && (!findPlayer(state, presentation.target)
      || !/^[A-Za-z0-9_-]{1,100}$/.test(presentation.intentId) || !presentation.ability.trim())) {
      throw new GameLoopError('invalid declaration presentation');
    }
    const actor = findPlayer(state, request.player)!;
    const ctx = contexts.buildContext(actor);
    const approval = declarationApprovals.get(approvalKey(request));
    if (approval !== undefined) {
      declarationApprovals.delete(approvalKey(request));
      if (approval.signature !== approvalSignature(request)) throw new GameLoopError('declaration conditions changed after approval');
    } else await definition.confirm?.(ctx, claim, getActualDayAbility(ctx, registry, definition.id));
    const target = presentation ? findPlayer(state, presentation.target) : undefined;
    const wasAlive = target ? isAliveForRules(target) : false;
    if (approval?.registration || actor.registeredAlive) {
      declarationContext = {
        seat: request.player,
        context: contexts.buildContext(actor, { declarationRegistration: approval?.registration, simulateSecret: true }),
      };
    }
    try {
      await submitPublicClaim(state, request, { bus, registry, statementTruth: approval?.statementTruth });
    } finally {
      declarationContext = undefined;
    }
    await definition.perform?.(ctx, claim);
    if (definition.logResolution && presentation) {
      recordGameEvent(state, { audience: { kind: 'public' }, event: { type: 'declaration.resolved', actor: request.player,
        ...presentation, died: wasAlive && !isAliveForRules(findPlayer(state, presentation.target)!) } });
    }
    if (key) completeIntent(key, signature);
    const checkpoints = [await checkpoint('publicClaim')];
    announcePublicLifecycle();
    return result(checkpoints);
  };

  const privateVisit = async (seat: number, request: PrivateVisitRequest, intentId: string): Promise<GameLoopResult> => {
    assertRunningDay('privateVisit');
    const actor = findPlayer(state, seat);
    if (!actor || state.dayState.dayEnded) throw new GameLoopError('cannot visit outside an active day');
    const definition = resolveDayPrivateVisit(registry, request);
    if (!definition) throw new GameLoopError('unknown private visit request');
    if (!isPubliclyAlive(state, seat) && !definition.allowDead) throw new GameLoopError('only a living player may visit during the day');
    definition.validate?.(request);
    const key = `privateVisit:${seat}:${intentId}`;
    const signature = JSON.stringify({ day: state.dayNumber, request });
    if (completedIntent(key, signature)) return result();
    let bindings;
    if (definition.scriptRequest) {
      const { role, actors } = definition.scriptRequest;
      if (!deps.scriptRoles?.includes(role) || !actors.includes(actor.role) || !actor.alive) {
        throw new GameLoopError('private request is unavailable');
      }
      recordGameEvent(state, { audience: { kind: 'seat', seat }, actorSeat: seat, event: {
        type: 'choice.made', chooserSeat: seat, displayRole: actor.role, choiceKind: 'role',
        grantedByOther: true, selection: { role },
      } });
    }
    if (definition.invitedBy) {
      const target = findPlayer(state, Number(request.question));
      const { team, role } = definition.invitedBy;
      const eligible = registry.get(actor.role)?.team === team || (team === 'demon' && state.demonHolderSeat === seat);
      if (!target || !eligible || !invitedGuess(registry, definition, { seat, entries: state.journal.entries })?.remaining) {
        throw new GameLoopError('private visit is unavailable');
      }
      const spent = state.journal.entries.some(entry => isGuestGuess(entry, definition.id));
      // Both the successful and ignored guesses give only the same private receipt.
      recordGameEvent(state, { audience: { kind: 'seat', seat }, actorSeat: seat, event: {
        type: 'choice.made', chooserSeat: seat, displayRole: definition.id, choiceKind: 'player',
        grantedByOther: true, selection: { seats: [target.seat] },
      } });
      bindings = spent ? [] : activeAbilityBindings(state, registry, contexts, { seat: target.seat })
        .filter(binding => binding.role === role);
    } else {
      bindings = activeAbilityBindings(state, registry, contexts, { seat, includePlayer: () => true });
    }
    for (const entry of bindings) {
      const ctx = !definition.invitedBy && entry.player?.registeredAlive
        ? contexts.buildContext(actor, { simulateSecret: true }) : entry.buildContext();
      const routed = entry.grant?.maskedBy
        ? registry.get(entry.grant.maskedBy)?.maskGrants?.visit?.(ctx, request) : request;
      if (routed) await entry.plugin.hooks.onPrivateVisit?.(ctx, { player: { seat, alive: isAliveForRules(actor) }, request: routed });
    }
    completeIntent(key, signature);
    return result([await checkpoint('ability')]);
  };

  return {
    bus, prepareDeclarationReview, cancelDeclarationReview, approveDeclaration, publicClaim, privateVisit,
  };
}
