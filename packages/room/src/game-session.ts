import {
  createGameEngine, projectGameView, statusOf, UNLIMITED_VOTES, type DecisionGateway, type GameEngine,
} from '@ticktale/core';
import { RoomError } from './errors.js';
import { createImmediateMadness } from './immediate-madness.js';
import { createSessionCommands } from './session/commands.js';
import { createSessionDay } from './session/day.js';
import { createSessionDecisions, createSessionDelivery } from './session/decisions.js';
import { createSessionJournal } from './session/journal.js';
import { createNightReservations } from './table/reservations.js';
import type { GameSession, GameSessionDeps, SessionRuntime } from './session/types.js';

export type {
  ChatSpeaker, DeclarationReview, DeclarationReviewResult, GameJournalPage, GameJournalPageOptions, GameSession,
  GameSessionDeps, GameSessionSnapshot, PublicDeclaration, PublishedChat, RoomArchiveObserver, RoomJournalObservation,
  SeatHistoryEvent, SessionDayStage, SessionLifecycle, SessionVotingView,
} from './session/types.js';

/** 每局独立装配。引擎回调只在开局后使用，读到的始终是本局当前操作和阶段。 */
export function createGameSession(deps: GameSessionDeps): GameSession {
  const now = deps.now ?? (() => 0);
  let disposed = false;
  let notice: ReturnType<typeof setTimeout> | undefined;
  function changed() {
    if (notice !== undefined || disposed) return;
    // 等本轮决策的异步回执写入日志，再合并通知房间，避免读到半次行动。
    notice = setTimeout(() => {
      notice = undefined;
      decisions.flush();
      if (!disposed) { journal.capture(); deps.onChange?.(); }
    }, 0);
  }

  const runtime: SessionRuntime = {
    now, changed,
    get engine() { return engine; },
    get speech() { return speech; },
    get disposed() { return disposed; },
    get started() { return commands.started; },
    get lifecycle() { return commands.lifecycle; },
    get operation() { return commands.operation; },
    get declaring() { return declarations.inProgress; },
    get busy() { return !!commands.operation || declarations.inProgress; },
  };
  const delivery = createSessionDelivery(runtime, deps);
  const speech: ReturnType<typeof createImmediateMadness> = createImmediateMadness(() => engine, deps.registry, now,
    () => !disposed && engine.initialized && (runtime.lifecycle === 'running' || runtime.operation === 'enterNight')
      && (engine.state.phase === 'night' || day.stage !== 'complete'),
    () => !deps.automatedHost && control.view.mode === 'human');
  const journal = createSessionJournal(runtime, deps);
  const nightReservations = createNightReservations(runtime, journal);
  let resumeTableClock: (() => void) | undefined;
  const day = createSessionDay(runtime, deps, journal, (): DecisionGateway => gateway);
  const decisions = createSessionDecisions(runtime, deps, journal, day, delivery);
  const { gateway, control, routine, grimoire } = decisions;
  const { knowledge, publicAlive } = journal;
  const engine: GameEngine = createGameEngine({
    registry: deps.registry, gateway, random: deps.random,
    deferFirstNight: true,
    manualNightObservation: deps.manualProgression,
    groupImplicitActions: deps.liveStorytelling === true,
    isSpeechCurrent: speech.current,
    publicDayPolicy: day.deliveredDayPolicy,
    onPublicAnnouncement: journal.onPublicAnnouncement,
    beforeInformation: delivery.beforeInformation,
    onNightProgress: journal.onNightProgress,
    onNightBoundary: nightReservations.onBoundary,
    onDealt: journal.onDealt,
  });
  const commands = createSessionCommands(runtime, deps, journal, day, decisions, delivery);
  const { declarations } = commands;
  if (deps.automatedHost) control.setMode('automated');

  return {
    roomId: deps.roomId, gameId: deps.gameId, nightReservations,
    get initialized() { return engine.initialized; },
    get state() { return engine.state; },
    get lifecycle() { return runtime.lifecycle; },
    get busy() { return runtime.busy; },
    get closed() {
      const publishing = runtime.busy && runtime.lifecycle !== 'ended' && runtime.lifecycle !== 'failed';
      return disposed || (gateway.closed && !publishing);
    },
    get publicVoiceDay() {
      return runtime.lifecycle === 'running' && runtime.operation !== 'enterNight' && engine.state.phase === 'day'
        ? engine.state.dayNumber : undefined;
    },
    get evilChatMembers() { return journal.evilChatMembers; },
    seatNames: journal.seatNames,
    updateTable(update) {
      for (const old of engine.state.players) if (!update.order.includes(old.seat)) {
        declarations.releaseSeat(old.seat);
        journal.releaseSeat(old.seat);
      }
      engine.updateTable(update);
      if (update.polling) resumeTableClock ??= day.pause('all');
      else if (resumeTableClock) {
        resumeTableClock();
        resumeTableClock = undefined;
      }
      journal.commit(engine.state);
      changed();
    },
    syncMembers(next) {
      journal.syncMembers(next);
      grimoire.syncMembers(next);
    },

    start: commands.start,
    validate: commands.validate,
    dispatch: commands.dispatch,
    recordError: commands.recordError,
    get canInterruptDeclaration() { return declarations.canInterruptDeclaration(); },
    supportsDeclarationInterrupt: declarations.supportsDeclarationInterrupt,
    interruptDeclaration: declarations.interruptDeclaration,
    declarationReplay: declarations.declarationReplay,
    supportsMadnessInterrupt: declarations.supportsMadnessInterrupt,
    interruptMadness: declarations.interruptMadness,
    automaticMadness() {
      if (deps.automatedHost && control.view.mode === 'automated' && control.view.status !== 'failed'
          && (!runtime.operation || declarations.supportsMadnessInterrupt()) && !runtime.declaring) return speech.automatic();
    },

    get pending() { return gateway.pending(); },
    answer: decisions.answer,
    decisionForAnswer: decisions.decisionForAnswer,
    abandon: decisions.abandon,
    grimoireOperation: grimoire.operation,
    setStorytellerMode(mode) {
      if (disposed) throw new RoomError('invalid-game', 'session is closed');
      if (mode === 'automated' && speech.reviewing?.kind === 'witness') throw new RoomError('game-busy', '请先完成人工记录的言论裁定');
      try { control.setMode(mode); } catch { throw new RoomError('invalid-configuration', '说书人执行模式不可用'); }
    },
    setRoutineConfirmation(value) {
      if (disposed) throw new RoomError('invalid-game', 'session is closed');
      routine.set(value);
    },
    pauseAutomation() { control.fail(); },
    retryStoryteller() {
      if (disposed) throw new RoomError('invalid-game', 'session is closed');
      try { control.retry(); } catch { throw new RoomError('invalid-configuration', '没有失败的 AI 裁决可供重试'); }
    },
    get times() { return day.times; },
    setTime: day.setTime,
    setVote: day.setVote,
    advanceVote: day.advanceVote,
    tick() {
      if (disposed || !runtime.started) return;
      delivery.tick();
      declarations.tick();
      journal.capture();
      decisions.tick();
      if (!resumeTableClock) return day.tick(control.view);
    },

    get chatPosition() { return journal.chatPosition; },
    journalHead: journal.journalHead,
    journalPage: journal.journalPage,
    seatHistoryHead: journal.seatHistoryHead,
    seatHistory: journal.seatHistory,
    rememberIdentity: journal.rememberIdentity,
    knownIdentity: journal.knownIdentity,
    recordChat: journal.recordChat,
    getStorytellerContext() {
      journal.capture();
      const state = engine.state;
      const { nomination } = day;
      const actualLife = new Map(state.players.map(player => [player.seat, player.alive]));
      // A participating host is also bound by the current sealed choice window.
      const blindGroups = decisions.blindGroups();
      return {
        gameId: state.gameId, phase: state.phase, day: state.dayNumber, scriptRoles: journal.scriptRoles,
        script: { ...deps.script },
        knownIdentities: [...knowledge].map(([seat, identity]) => ({ seat, ...identity })),
        publicStatements: journal.publicStatements,
        players: grimoire.truthfulPlayers().map(row => ({ ...row, alive: actualLife.get(row.seat)!, publicAlive: publicAlive.get(row.seat) ?? true })),
        deadVotesRemaining: state.players.reduce((sum, player) => player.votes === UNLIMITED_VOTES ? sum : sum + player.votes, 0),
        journal: state.journal.entries.filter(entry => entry.event.type !== 'group-choice.resolved' || !blindGroups.has(entry.event.groupId)), releasedJournalSeqs: journal.releasedJournalSeqs,
        pendingInformation: delivery.pending,
        ...(nomination ? { pendingNomination: { ...nomination } } : {}),
        pendingExecution: state.dayState.pendingExecution,
      };
    },
    project(viewer, options = {}) {
      const state = journal.projectedState();
      if (!state) throw new RoomError('game-not-started', 'identities have not been dealt');
      return projectGameView(state, viewer, { ...options, playerKnowledge: knowledge, publicAlive });
    },
    snapshot(viewer, actorId) {
      const { operation, lifecycle } = runtime;
      const isStoryteller = viewer.kind === 'storyteller';
      const seat = viewer.kind === 'player' ? viewer.seat : null;
      const { visibleState, ...publication } = journal.snapshot(viewer, actorId);
      const { baseline } = journal;
      let view = visibleState
        ? projectGameView(visibleState, viewer, { playerKnowledge: knowledge, withJournal: false, publicAlive })
        : null;
      // Only the storyteller sees live identity and status changes. Life and
      // journal publication still follow the normal phase boundary.
      if (view?.kind === 'storyteller') {
        view = { ...view, players: view.players.map(player => {
          const current = engine.state.players.find(item => item.seat === player.seat);
          if (!current) return player;
          const { drunk, poisoned } = statusOf(current);
          return { ...player, role: current.role, alignment: current.alignment, status: { drunk, poisoned } };
        }) };
      }
      const error = isStoryteller && routine.failed ? '本次行动未完成，请检查当前状态。'
        : actorId ? commands.errorFor(actorId) : undefined;
      return {
        ...publication,
        ...decisions.snapshot(viewer, actorId),
        ...day.snapshot(seat, isStoryteller, view?.kind === 'storyteller', visibleState?.phase),
        ...declarations.snapshot(seat, isStoryteller),
        ...(isStoryteller ? { immediateMadness: speech.view(), madnessTasks: engine.getMadnessTasks() } : {}),
        ...(deps.manualProgression ? { manualProgression: true as const } : {}),
        ...(isStoryteller && deps.manualProgression && view && !view.verdict && (operation === 'enterNight' || view.phase === 'night' && lifecycle === 'running')
          ? { nightObservers: engine.getNightObservers() } : {}),
        gameId: deps.gameId, lifecycle, busy: runtime.busy,
        ...(operation && (isStoryteller || operation !== 'judgeMadness' || !speech.reviewing) ? { operation } : {}), view,
        ...(engine.state.setup.interactionRules ? {interactionRules:structuredClone(engine.state.setup.interactionRules)} : {}),
        actions: journal.actions(isStoryteller, seat),
        ...(lifecycle === 'ended' && baseline ? { revealedIdentities: baseline.players.map(player => ({ seat: player.seat, role: player.role, alignment: player.alignment })) } : {}),
        ...(error ? { error } : {}),
      };
    },
    close() {
      journal.capture();
      disposed = true;
      if (notice !== undefined) clearTimeout(notice);
      declarations.close();
      journal.close();
      delivery.close();
      decisions.close();
      day.close();
    },
  };
}
