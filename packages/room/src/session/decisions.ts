import {
  createDecisionGateway, type AccountId, type CommandActor, type DecisionGateway, type DecisionId,
  type GameEngineDeps, type GameViewer, type GrimoireForm, type GroupChoiceMetadata, type GroupChoiceView,
  type JsonValue, type PendingDecision, type PendingStorytellerInformation,
} from '@ticktale/core';
import { createDeliveryClock, DEFAULT_DELIVERY_DELAY } from '../delivery-clock.js';
import { RoomError } from '../errors.js';
import type { RoomGameCommand } from '../game-command.js';
import { createGrimoireAccess } from '../grimoire-access.js';
import { demonBluffs } from '../grimoire-records.js';
import { createRoutineConfirmationControl } from '../routine-confirmation.js';
import { createStorytellerControl } from '../storyteller-control.js';
import type { SessionDay } from './day.js';
import type { SessionJournal } from './journal.js';
import type { GameSessionDeps, SessionRuntime } from './types.js';

type GroupClock = Extract<RoomGameCommand, { type: 'groupChoiceClock' }>;
export type SessionDecisions = ReturnType<typeof createSessionDecisions>;
export type SessionDelivery = ReturnType<typeof createSessionDelivery>;

/** 信息、魔典和公开裁决共享同一个送达时钟，接收人只在实际发布后获得回执。 */
export function createSessionDelivery(runtime: SessionRuntime, deps: GameSessionDeps) {
  const delivery = createDeliveryClock(deps.deliveryDelay ?? DEFAULT_DELIVERY_DELAY, runtime.now, deps.deliveryRandom);
  const pendingInformation = new Map<string, PendingStorytellerInformation>();
  function publicationId(...source: readonly unknown[]): string {
    return JSON.stringify([deps.gameId, ...source]);
  }
  const beforeInformation: NonNullable<GameEngineDeps['beforeInformation']> = async (seat, message, actionId, informationDelivery) => {
    const batchId = informationDelivery?.batchId ?? publicationId('information', actionId ?? runtime.operation,
      runtime.engine.state.journal.entries.at(-1)?.seq ?? 0, seat, message);
    const recipients = informationDelivery?.recipientSeats ?? [seat];
    // Receipts are appended only after publication; keep the validated result
    // in the host read model while the recipient is waiting.
    const actualMessage = structuredClone(message);
    function freeze(value: unknown): void {
      if (value !== null && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
    }
    freeze(actualMessage);
    for (const recipientSeat of recipients) pendingInformation.set(publicationId(batchId, recipientSeat), Object.freeze({
      recipientSeat, day: runtime.engine.state.dayNumber, phase: runtime.engine.state.phase, delivery: 'pending', actualMessage,
      ...(actionId ? { actionId } : {}) }));
    try {
      await delivery.wait(batchId);
      if (runtime.disposed) throw new RoomError('invalid-game', 'session was closed');
    }
    finally { for (const recipientSeat of recipients) pendingInformation.delete(publicationId(batchId, recipientSeat)); }
  };

  return {
    beforeInformation,
    get pending() { return Object.freeze([...pendingInformation.values()]); },
    clearPending() { pendingInformation.clear(); },
    waitForGrimoire(id: DecisionId) {
      const released = delivery.wait(publicationId('grimoire', id));
      // Preserve synchronous authorization for the disabled range while still
      // registering it through the shared publication operation.
      return (deps.deliveryDelay?.maxSeconds ?? 0) > 0 ? released : undefined;
    },
    waitForResult(name: string, previousSeq: number) {
      return delivery.wait(publicationId('public', name, previousSeq, runtime.engine.state.journal.entries.at(-1)?.seq ?? 0));
    },
    waitForDecline(day: number, actor: number, id: string) {
      return delivery.wait(publicationId('declaration-review', day, actor, id, 'declined'));
    },
    tick: delivery.tick,
    close: delivery.close,
  };
}

function canonicalAnswer(value: unknown): string {
  const normalize = (item: unknown): unknown => Array.isArray(item) ? item.map(normalize)
    : item !== null && typeof item === 'object'
      ? Object.fromEntries(Object.entries(item).sort(([left], [right]) => left.localeCompare(right)).map(([key, child]) => [key, normalize(child)])) : item;
  return JSON.stringify(normalize(value)) ?? 'undefined';
}

/** 将决策交给注入的网关，保留它的持久化回调、解析错误及外部直接打开的问题。 */
export function createSessionDecisions(runtime: SessionRuntime, deps: GameSessionDeps,
  journal: Pick<SessionJournal, 'knowledge' | 'cardState' | 'logGrimoire' | 'capture' | 'opened' | 'answered' | 'baseline'>,
  day: Pick<SessionDay, 'nightDuration' | 'observeVote' | 'voting' | 'abstain'>,
  delivery: Pick<SessionDelivery, 'clearPending' | 'waitForGrimoire'>) {
  const { now, changed } = runtime;
  const { knowledge, cardState } = journal;
  const source = deps.gateway ?? createDecisionGateway();
  const answeredDecisions = new Map<DecisionId, { decision: PendingDecision; answer: string }>();
  const choiceDeadlines = new Map<DecisionId, number>();
  const delegatedChoices = new Set<DecisionId>();
  const choiceGroups = new Map<string, { metadata: GroupChoiceMetadata; startedAt: number; deadlineAt?: number; frozen?: true;
    drafts: Map<number, JsonValue> }>();
  function groupView(group: NonNullable<ReturnType<typeof choiceGroups.get>>, seat: number | null, host: boolean): GroupChoiceView {
    const { metadata } = group;
    const blindHost = host && metadata.visibility === 'sealed' && gateway.pending().some(decision => decision.group?.id === metadata.id && decision.ownerSeat === 0);
    const revealDrafts = host && !blindHost || metadata.visibility === 'public' && metadata.mutableUntilDeadline
      || metadata.shareDrafts && seat !== null && metadata.seats.includes(seat);
    return { id: metadata.id, mode: metadata.mode, visibility: metadata.visibility, startedAt: group.startedAt,
      ...(group.deadlineAt !== undefined ? { deadlineAt: group.deadlineAt } : {}),
      ...(metadata.mutableUntilDeadline ? { mutableUntilDeadline: true } : {}),
      ...(metadata.shareDrafts && (host || seat !== null && metadata.seats.includes(seat)) ? { shareDrafts: true } : {}),
      ...(seat !== null && group.drafts.has(seat) ? { ownDraft: group.drafts.get(seat)! } : {}),
      ...(revealDrafts ? { drafts: [...group.drafts].map(([seat, value]) => ({ seat, value })) } : {}) };
  }
  function freezeGroup(groupId: string) {
    const group = choiceGroups.get(groupId);
    if (!group) throw new RoomError('invalid-game', '群体选择已结束');
    group.frozen = true;
    for (const decision of gateway.pending()) if (decision.group?.id === groupId) gateway.abandon(decision.id);
    changed();
  }
  function isChoiceDelegated(id: DecisionId): boolean {
    if (deps.automatedHost) return false;
    const deadline = choiceDeadlines.get(id);
    return deadline !== undefined && now() >= deadline;
  }
  function assertChoiceController(decision: PendingDecision | undefined, storyteller: boolean): void {
    if (decision?.ownerSeat === undefined || decision.kind === 'vote') return;
    if (decision.group) {
      if (decision.ownerSeat === 0 ? !storyteller : storyteller) throw new RoomError('forbidden', '群体选择只能由本席提交，主持可统一结束倒数');
      return;
    }
    const delegated = isChoiceDelegated(decision.id);
    if (storyteller && !delegated) throw new RoomError('forbidden', '玩家尚未超时，请等待玩家完成选择');
    if (!storyteller && delegated) throw new RoomError('forbidden', '操作已超时，请等待说书人代为处理');
  }

  const grimoire = createGrimoireAccess({
    registry: deps.registry, state: () => runtime.engine.state, now, duration: day.nightDuration, changed,
    pending: id => source.pending().some(decision => decision.id === id),
    waitForPublication: delivery.waitForGrimoire,
    perceivedRole: seat => knowledge.get(seat)?.role,
    log: journal.logGrimoire,
  });
  grimoire.syncMembers(deps.members ?? []);
  const observeOpened = () => {
    for (const decision of source.pending()) {
      if (decision.group && !choiceGroups.has(decision.group.id)) {
        const metadata = decision.group;
        const startedAt = now();
        choiceGroups.set(metadata.id, {
          metadata, startedAt, drafts: new Map(),
          ...(!deps.liveStorytelling && metadata.timeoutMs !== undefined ? { deadlineAt: startedAt + metadata.timeoutMs } : {}),
        });
      }
      if (!decision.group && !(decision.question as { playerOnly?: boolean }).playerOnly && !deps.manualProgression && !deps.automatedHost && decision.kind === 'choose' && decision.ownerSeat !== undefined && runtime.engine.state.phase === 'night' && !choiceDeadlines.has(decision.id)) {
        choiceDeadlines.set(decision.id, now() + day.nightDuration());
      }
      if (decision.kind === 'vote') day.observeVote(decision);
    }
    changed();
  };
  // Delegate to the supplied gateway so its persistence callbacks, parse errors,
  // and directly opened pending decisions retain their original semantics.
  const gateway: DecisionGateway = {
    get closed() { return source.closed; },
    isGroupAbandoned: id => choiceGroups.get(id)?.frozen === true || source.isGroupAbandoned?.(id) === true,
    open(request) {
      journal.capture();
      const question = request.question as { actorSeat?: number; roleId?: string; form?: GrimoireForm };
      // 正式房间和线下交接使用同一份授权记录。单人推演沿用原有的座位投影。
      const spyRecords = (!deps.manualProgression || !!deps.liveStorytelling)
        && question?.roleId === 'spy' && question.form?.type === 'grimoire' && !question.form.editable;
      const players = question?.form?.type === 'grimoire' ? grimoire.truthfulPlayers() : undefined;
      const canShowBluffs = spyRecords && players && demonBluffs(runtime.engine.state,
        request.grimoireCapability?.project(players) ?? [], deps.registry).length > 0;
      const form = players && question.form ? { ...question.form, players, ...(canShowBluffs ? { canShowBluffs: true as const } : {}) } : undefined;
      const result = source.open(form ? { ...request, question: { ...request.question, form } } : request);
      const decision = source.pending().find(decision => decision.id === request.id);
      if (decision && form && question.actorSeat !== undefined) {
        grimoire.begin(decision.id, question.actorSeat, form, request.parse, answer => source.answer(decision.id, answer), request.grimoireCapability, spyRecords);
      }
      if (decision) journal.opened(decision);
      const reference = (decision?.question as { reference?: { winner?: unknown } } | undefined)?.reference;
      if (decision && !(deps.liveStorytelling && reference?.winner !== undefined)) routine.opened(decision);
      observeOpened();
      void result.then(changed, changed);
      return result;
    },
    pending: () => source.pending(),
    answer(id, answer) {
      const accepted = answeredDecisions.get(id);
      if (accepted) {
        if (accepted.answer !== canonicalAnswer(answer)) throw new RoomError('invalid-game', '这项行动已用其他答案处理');
        return;
      }
      if (grimoire.approve(id, answer)) return;
      const decision = source.pending().find(decision => decision.id === id);
      if (decision?.group) {
        const group = choiceGroups.get(decision.group.id)!;
        if (!deps.liveStorytelling && group.deadlineAt !== undefined && now() >= group.deadlineAt) { freezeGroup(group.metadata.id); throw new RoomError('invalid-game', '群体选择时间已到'); }
      }
      source.answer(id, answer);
      if (decision?.group && decision.ownerSeat !== undefined) {
        const draft = source.pending().find(candidate => candidate.id === id)?.draft;
        const value = draft ?? (Array.isArray(answer) ? answer[0] : answer);
        choiceGroups.get(decision.group.id)!.drafts.set(decision.ownerSeat, value as JsonValue);
        if (decision.group.mutableUntilDeadline) { changed(); return; }
      }
      if (decision) answeredDecisions.set(id, { decision, answer: canonicalAnswer(answer) });
      if (decision) journal.answered(decision, answer);
      changed();
    },
    abandon(id) {
      const decision = source.pending().find(candidate => candidate.id === id);
      if (grimoire.approved(id)) grimoire.end(); else source.abandon(id);
      if (decision?.group) cardState.groupSettled(decision);
      changed();
    },
    close() { delivery.clearPending(); grimoire.discard(); source.close(); changed(); },
  };
  const routine = createRoutineConfirmationControl(gateway, changed, deps.confirmRoutineActions ?? true);
  // Approval leaves the engine action pending, but it is no longer a question
  // for automation (even if execution mode is toggled while the player views).
  const control = createStorytellerControl({ ...gateway,
    pending: () => gateway.pending().filter(decision => !grimoire.approved(decision.id) && !routine.owns(decision.id)),
  }, deps.decideStoryteller, changed);

  function blindGroups() {
    return new Set(gateway.pending().filter(decision => decision.group?.visibility === 'sealed' && decision.ownerSeat === 0)
      .map(decision => decision.group!.id));
  }

  return {
    gateway, control, routine, grimoire, blindGroups,
    flush() {
      const pendingIds = new Set(source.pending().map(decision => decision.id));
      for (const id of choiceDeadlines.keys()) if (!pendingIds.has(id)) { choiceDeadlines.delete(id); delegatedChoices.delete(id); }
      if (!runtime.disposed) control.pump();
    },
    validateClock(command: GroupClock, actor: CommandActor) {
      if (actor.kind !== 'storyteller') throw new RoomError('forbidden', '只有说书人可以调整倒数');
      if (!choiceGroups.has(command.groupId) || !gateway.pending().some(decision => decision.group?.id === command.groupId)) throw new RoomError('invalid-game', '群体选择已结束');
      if (deps.liveStorytelling) {
        const group = choiceGroups.get(command.groupId)!;
        if (!group.metadata.timeoutMs || (command.freeze
          ? group.deadlineAt === undefined || now() < group.deadlineAt
          : group.deadlineAt !== undefined || command.deadlineAt === undefined)) {
          throw new RoomError('invalid-game', '当前不能开始或结束现场倒数');
        }
      }
      if (command.deadlineAt !== undefined && (!Number.isSafeInteger(command.deadlineAt) || command.deadlineAt < now())) throw new RoomError('invalid-game', '无效群体选择截止时间');
    },
    updateClock(command: GroupClock) {
      const group = choiceGroups.get(command.groupId)!;
      if (command.freeze) freezeGroup(command.groupId);
      else if (deps.liveStorytelling) {
        group.startedAt = now();
        group.deadlineAt = group.startedAt + group.metadata.timeoutMs!;
      }
      else if (command.deadlineAt === undefined) delete group.deadlineAt;
      else group.deadlineAt = command.deadlineAt;
      changed();
    },
    answer(id: DecisionId, answer: unknown, storyteller = false) {
      const accepted = answeredDecisions.get(id);
      const decision = gateway.pending().find(candidate => candidate.id === id) ?? accepted?.decision;
      if (accepted) {
        if (accepted.answer !== canonicalAnswer(answer)) throw new RoomError('invalid-game', '这项行动已用其他答案处理');
        return;
      }
      if (decision?.kind === 'vote' && day.voting) throw new RoomError('forbidden', '投票请通过举手操作，指针经过时统一定票');
      assertChoiceController(decision, storyteller);
      if ((decision?.ownerSeat === undefined || decision.group && decision.ownerSeat === 0) && control.view.mode !== 'human') throw new RoomError('forbidden', '说书人决策正在自动执行');
      gateway.answer(id, answer);
    },
    decisionForAnswer(id: DecisionId) { return gateway.pending().find(candidate => candidate.id === id) ?? answeredDecisions.get(id)?.decision; },
    abandon(id: DecisionId, storyteller = false) {
      const decision = gateway.pending().find(candidate => candidate.id === id);
      assertChoiceController(decision, storyteller);
      if (!day.abstain(id, storyteller)) gateway.abandon(id);
    },
    tick() {
      grimoire.validate();
      if (runtime.speech.expired) {
        const stale = gateway.pending().find(decision => {
          const form = (decision.question as { form?: { type?: string; immediate?: true } }).form;
          return decision.kind === 'storyteller' && form?.type === 'madness' && form.immediate;
        });
        if (stale) gateway.answer(stale.id, { execute: false });
      }
      // At a live table the deadline fixes physical choices. The host still needs time to transcribe them.
      for (const [id, group] of choiceGroups) if (!deps.liveStorytelling && group.deadlineAt !== undefined && now() >= group.deadlineAt
        && gateway.pending().some(decision => decision.group?.id === id)) freezeGroup(id);
      for (const [id, deadline] of choiceDeadlines) if (!deps.automatedHost && now() >= deadline && !delegatedChoices.has(id)) { delegatedChoices.add(id); changed(); }
      control.pump();
    },
    snapshot(viewer: GameViewer, actorId?: AccountId) {
      const isStoryteller = viewer.kind === 'storyteller';
      const seat = viewer.kind === 'player' ? viewer.seat : null;
      const display = grimoire.view(viewer, actorId);
      const decisions = gateway.pending().filter(decision => !grimoire.approved(decision.id) && decision.kind !== 'vote' && (
        isStoryteller || (seat !== null && decision.ownerSeat === seat)
      )).map(decision => ({
        decision: decision.group && decision.question && typeof decision.question === 'object'
          ? { id: decision.id, kind: decision.kind, ownerSeat: decision.ownerSeat,
            question: { ...decision.question, presentation: cardState.presentationFor(decision.id, !isStoryteller), group: groupView(choiceGroups.get(decision.group.id)!, seat, isStoryteller) } }
          : !isStoryteller && seat !== null && decision.question && typeof decision.question === 'object'
          ? { ...decision, question: { ...decision.question, roleId: knowledge.get(seat)?.role,
            presentation: cardState.presentationFor(decision.id, true) } }
          : decision,
        canAnswer: deps.liveStorytelling && isStoryteller && decision.kind === 'choose' ? true
          : decision.group ? (isStoryteller ? decision.ownerSeat === 0 && control.view.mode === 'human' : seat === decision.ownerSeat)
          : isStoryteller
          ? decision.ownerSeat === undefined ? control.view.mode === 'human' && (!routine.owns(decision.id) || routine.failed) : isChoiceDelegated(decision.id)
          : seat === decision.ownerSeat && !isChoiceDelegated(decision.id),
        ...(choiceDeadlines.has(decision.id) ? { deadline: choiceDeadlines.get(decision.id)!, delegated: isChoiceDelegated(decision.id) } : {}),
        ...(decision.group && choiceGroups.get(decision.group.id)?.deadlineAt !== undefined ? { deadline: choiceGroups.get(decision.group.id)!.deadlineAt } : {}),
      }));
      const blindHostGroups = isStoryteller ? blindGroups() : new Set<string>();
      const actionCards = isStoryteller || seat !== null
        ? cardState.project(isStoryteller ? { kind: 'storyteller' } : { kind: 'player', seat: seat!, revealed: !!journal.baseline?.journal.revealed }).map(card => {
          const pending = decisions.find(({ decision }) => {
            const ref = (decision.question as { presentation?: { actionId: string; stepIndex: number } }).presentation
              ?? cardState.presentationFor(decision.id, !isStoryteller);
            return ref?.actionId === card.actionId && ref.stepIndex === card.stepIndex;
          });
          const { decisionId: _decisionId, ...readOnly } = card;
          const windowId = cardState.sealedWindowFor(card.cardId);
          if (windowId && blindHostGroups.has(windowId) && !(deps.liveStorytelling && pending)) return { ...readOnly, content: { type: 'status' as const, key: 'host.wait.player' as const }, stage: 'waitingPlayer' as const, canSubmit: false };
          if (pending?.canAnswer && ['editing', 'waitingPlayer'].includes(card.stage))
            return { ...card, decisionId: pending.decision.id, canSubmit: true, stage: 'editing' as const };
          return { ...readOnly, canSubmit: false };
        }) : undefined;
      return {
        groupChoices: [...choiceGroups.values()].filter(group => gateway.pending().some(decision => decision.group?.id === group.metadata.id)
          && (isStoryteller || seat !== null && (group.metadata.mode === 'parallel' ? group.metadata.seats.includes(seat)
            : group.drafts.has(seat) || gateway.pending().some(decision => decision.group?.id === group.metadata.id && decision.ownerSeat === seat))
            || group.metadata.visibility === 'public' && group.metadata.mutableUntilDeadline)).map(group => groupView(group, seat, isStoryteller)),
        ...(isStoryteller ? { confirmRoutineActions: routine.confirmRoutineActions } : {}),
        ...(isStoryteller || seat !== null ? {
          actionCards,
          phaseCompletions: cardState.phaseCompletions(),
        } : {}),
        ...(display ? { grimoire: display } : {}),
        ...(grimoire.completed(viewer, actorId) ? { grimoireCompleted: true as const } : {}),
        ...(isStoryteller || deps.automatedHost ? { storytellerControl: {
          ...control.view, status: !isStoryteller && control.view.status === 'waiting' ? 'idle' : control.view.status,
        } } : {}),
        decisions,
      };
    },
    close() {
      routine.dispose();
      answeredDecisions.clear();
      control.dispose();
      gateway.close();
    },
  };
}
