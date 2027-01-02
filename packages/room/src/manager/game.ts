import { allowsTableNomination, STORYTELLER_SEAT } from '@ticktale/core';
import type { AccountId, CommandActor, GameViewer, PendingDecision, RoomId } from '@ticktale/core';
import { copyAiSpeechConfig } from '../ai-speech.js';
import { RoomError } from '../errors.js';
import { isStorytellerCommand, type RoomCommandResult, type RoomGameCommand } from '../game-command.js';
import { toRoomCommandError, toRoomDecisionError } from '../game-errors.js';
import { createGameSession, type GameSession } from '../game-session.js';
import {
  assertGeneratedGameId, isHumanStoryteller, readRoomTime, requireAiAccess, requireHost, requireMember,
  requirePreparationController, requireStoryteller,
} from '../lobby.js';
import { normalizeScript, randomRolePresets, startSeats } from '../preparation.js';
import { assertRoomAction, transitionRoom } from '../room-state.js';
import { cloneRoom, roomView, type Room, type RoomStartConfiguration } from '../room.js';
import { assertTime, DEFAULT_TIMES, type TimeKey } from '../timing.js';
import { roomOperation, type RoomSessions, type RoomTransactions } from './lifecycle.js';
import type { RoomManager, RoomManagerDeps, RoomOperation, SeatActionGuard } from './types.js';

type GameOperations = Pick<RoomManager,
  'startGame' | 'dispatch' | 'publicVoiceRoom' | 'grimoireOperation' | 'getGameSnapshot' | 'getGameJournal' |
  'getSeatHistory' | 'getGameView' | 'pendingDecisions' | 'answerDecision' | 'abandonDecision' |
  'setVote' | 'advanceVote' | 'setStorytellerMode' | 'retryStoryteller' | 'tick'>;

type GameDeps = Pick<RoomManagerDeps,
  'registry' | 'random' | 'manualProgression' | 'restoring' | 'aiAvailable' | 'gameId' | 'archive' | 'roleMetadata' |
  'createGateway' | 'now' | 'liveStorytelling' | 'deliveryRandom' | 'decideStoryteller' | 'repository' |
  'beforeGameStarted' | 'onGameStarted' | 'onGameDealt'>;

/**
 * 玩家只能操作自己的决策；说书人是例外：玩家掉线且暂时无法重连时，由说书人
 * 代为回答或放弃，事后告知本人。房间层没有在线状态，何时把代操作入口交给
 * 说书人、如何事后告知，都是通信层的职责。
 */
function assertDecisionOwner(viewer: GameViewer, decision: PendingDecision): void {
  const owned = viewer.kind === 'storyteller'
    || (viewer.kind === 'player' && decision.ownerSeat === viewer.seat);
  if (!owned) throw new RoomError('decision-not-owner', 'this decision belongs to another participant');
}

/** 绑定当前成员与会话后才执行命令或投影。等待玩家的命令保留写入权，回应和审核直接交给它。 */
export function createGameOperations(deps: GameDeps, rooms: RoomTransactions, games: RoomSessions): GameOperations {
  const { find, loadLobby, stamp, notify, writing } = rooms;
  const { sessions, loadSession, operate, register, reclaimSession, finishRoom, rollbackStart } = games;

  function prepareGame(current: Room, actorId: AccountId, configuration?: RoomStartConfiguration) {
    requirePreparationController(current, actorId);
    if (current.storyteller.kind === 'ai' || current.members.some(member => member.ai)) requireAiAccess(current, actorId);
    if (current.storyteller.kind === 'human' && !configuration) throw new RoomError('invalid-game-setup', 'human hosting requires a complete configuration');
    if (current.storyteller.kind === 'ai' && configuration) throw new RoomError('forbidden', 'AI room configuration is server-generated');
    if (sessions.has(current.id)) throw new RoomError('game-already-started', 'a game session already exists for this room');
    const prepared = cloneRoom(current);
    prepared.reservedMinion = configuration?.reservedMinion;
    const starter = requireMember(prepared, actorId);
    if (configuration) {
      if (configuration.seatCount !== current.seatCount) throw new RoomError('invalid-game-setup', '座位人数已变化，请重新核对配置');
      prepared.script = normalizeScript(configuration.script, deps.registry);
      for (const key of Object.keys(DEFAULT_TIMES) as TimeKey[]) assertTime(key, configuration.times[key]);
      prepared.times = { ...configuration.times };
      const presets = configuration.rolePresets;
      if (presets.length !== current.seatCount || new Set(presets.map(preset => preset.seat)).size !== current.seatCount
        || presets.some(preset => !Number.isSafeInteger(preset.seat) || preset.seat < 1 || preset.seat > current.seatCount)) {
        throw new RoomError('invalid-role-assignment', '请为当前每个座位各配置一个角色');
      }
      prepared.rolePresets = presets.map(preset => ({ ...preset, ...(preset.choices ? { choices: { ...preset.choices } } : {}) }));
    }
    if (current.storyteller.kind === 'ai') {
      if (prepared.script) prepared.script = normalizeScript(prepared.script, deps.registry);
      prepared.rolePresets = randomRolePresets(prepared, deps.registry, deps.random);
    }
    return { prepared, starter, ...startSeats(prepared, deps.registry, deps.restoring?.()) };
  }

  const gameActor = (room: Room, actorId: AccountId, type: RoomGameCommand['type']): CommandActor => {
    const member = requireMember(room, actorId);
    if (room.table?.exile && type !== 'forceEnd') throw new RoomError('game-busy', '请先结束流放表决');
    if (type === 'nominate' && isHumanStoryteller(room, actorId)) {
      const game = sessions.get(room.id);
      if (game?.initialized && allowsTableNomination(game.state)) return { kind: 'player', seat: STORYTELLER_SEAT };
    }
    if (isStorytellerCommand(type)) {
      const simulationHost = deps.manualProgression && room.hostId === actorId &&
        ['enterNight', 'enterDay', 'nominations', 'startVote', 'endNominations', 'execute'].includes(type);
      if (!isHumanStoryteller(room, actorId) && !simulationHost) {
        throw new RoomError('forbidden', 'only the storyteller may perform this action');
      }
      return { kind: 'storyteller' };
    }
    if (type !== 'nominate' && type !== 'publicClaim' && type !== 'privateVisit') {
      throw new RoomError('invalid-game-command', `unknown game command: ${String(type)}`);
    }
    if (isHumanStoryteller(room, actorId) || member.seat === null) {
      throw new RoomError('forbidden', 'only a seated player may perform this action');
    }
    return { kind: 'player', seat: member.seat };
  };

  function guardAction(id: RoomId, room: Room, session: GameSession, actorId: AccountId, guard?: SeatActionGuard) {
    if (!guard) return;
    if (games.disposed || session !== sessions.get(id) || session.gameId !== guard.gameId)
      throw new RoomError('game-not-started', 'seat operation belongs to another game');
    const member = requireMember(room, actorId);
    if (!guard.operationId || member.seat !== guard.seat || member.seat === null || isHumanStoryteller(room, actorId))
      throw new RoomError('forbidden', 'seat operation binding is invalid');
    if (!guard.valid(session.snapshot({ kind: 'player', seat: member.seat }, actorId)))
      throw new RoomError('command-not-allowed', 'seat operation window closed');
  }

  const dispatchOwned = (id: RoomId, actorId: AccountId, command: RoomGameCommand, guard?: SeatActionGuard): RoomOperation<RoomCommandResult> => {
    return operate(id, async accept => {
      const room = await find(id);
      assertRoomAction(room, 'game');
      const session = sessions.get(id);
      if (!session) throw new RoomError('game-not-started', 'no game session is attached to this room');
      const actor = gameActor(room, actorId, command.type);
      session.syncMembers(room.members);
      let result: RoomCommandResult;
      try {
        guardAction(id, room, session, actorId, guard);
        session.validate(command, actor);
        accept(session.gameId);
        result = await session.dispatch(command, actor, actorId);
      } catch (cause) { throw toRoomCommandError(cause, command.type); }
      if (session.state.status === 'ended') {
        try { await finishRoom(id, session); }
        catch (cause) { session.recordError(actorId); throw cause; }
      }
      return result;
    });
  };

  const game: GameOperations = {
    startGame(id, actorId, configuration) {
      return operate(id, async accept => {
        const current = await loadLobby(id);
        const { prepared, starter, script, seats, setupChoices, outsiderChoices } = prepareGame(current, actorId, configuration);
        if (current.storyteller.kind === 'ai' && (!current.aiOwnerId || !await deps.aiAvailable?.(current.aiOwnerId))) {
          throw new RoomError('ai-model-unavailable', '说书人尚未配置可用模型');
        }
        // 开局瞬间的房主是本局付费者：补位后房主被换成没有模型的账号时在这里拒绝。
        if (prepared.members.some(member => member.ai)
          && !(current.storyteller.kind === 'ai' && current.aiOwnerId === current.hostId)
          && !await deps.aiAvailable?.(current.hostId)) {
          throw new RoomError('ai-model-unavailable', '房主尚未配置可用的玩家模型');
        }
        const gameId = deps.gameId();
        assertGeneratedGameId(gameId);

        const session = createGameSession({
          members: prepared.members, archive: deps.archive,
          storytellerAccountId: current.storyteller.kind === 'human' ? current.storyteller.accountId : undefined,
          times: { ...DEFAULT_TIMES, ...prepared.times },
          roomId: id,
          gameId,
          registry: deps.registry, roleMetadata: deps.roleMetadata,
          random: deps.random,
          gateway: deps.createGateway?.(),
          now: deps.now,
          onChange: () => notify(id),
          automatedHost: current.storyteller.kind === 'ai',
          manualProgression: deps.manualProgression,
          liveStorytelling: !!deps.liveStorytelling,
          deliveryDelay: { ...prepared.deliveryDelay }, deliveryRandom: deps.deliveryRandom,
          confirmRoutineActions: prepared.confirmRoutineActions ?? true,
          script: { id: script.id, name: script.name, minPlayers: script.minPlayers, maxPlayers: script.maxPlayers },
          // Decisions need the current working state; client snapshots retain the committed baseline.
          decideStoryteller: deps.decideStoryteller?.(id, current.aiOwnerId, () => session.getStorytellerContext(), gameId),
        });

        const playing = cloneRoom(prepared);
        transitionRoom(playing, 'start');
        stamp(playing, current, Math.max(readRoomTime(deps.now), current.updatedAt));
        try {
          if (!await deps.repository.save(playing, current.version)) throw new RoomError('version-conflict', 'room changed; reload before starting');
        } catch (cause) {
          try { session.close(); } catch { /* Cleanup must not replace the CAS failure. */ }
          throw cause;
        }
        if (games.disposed) {
          try { session.close(); } catch { /* Cleanup must not skip rollback of the admitted CAS. */ }
          await rollbackStart(id, playing);
          throw new RoomError('invalid-game', 'manager is disposed');
        }

        register(session, prepared.members, starter);
        try {
          if (deps.beforeGameStarted) await deps.beforeGameStarted(roomView(playing), gameId, starter);
          if (games.disposed || sessions.get(id) !== session) throw new RoomError('invalid-game', 'session closed during registration');
          // Attach player controllers before the engine can suspend on a first-night choice.
          deps.onGameStarted?.(roomView(playing), gameId, Object.freeze([...script.roles]), copyAiSpeechConfig(playing.aiSpeech));
          accept(gameId);
          notify(id);
          await session.start({
            gameId,
            ...(prepared.table ? { table: prepared.table } : {}),
            script: { roles: [...script.roles], minPlayers: script.minPlayers, maxPlayers: script.maxPlayers },
            seats,
            reservedMinion: prepared.reservedMinion,
            setupChoices,
            outsiderChoices,
            options: { spectatorVisibility: current.spectatorVisibility },
          }, actorId);
        } catch (cause) {
          if (sessions.get(id) === session) {
            try { reclaimSession(id); } catch { /* Preserve the engine failure and still roll back. */ }
          }
          await rollbackStart(id, playing);
          throw cause;
        }
        deps.onGameDealt?.(roomView(playing), gameId, starter, script.name, playing.instanceId);
        if (session.state.status === 'ended') {
          try { return { room: await finishRoom(id, session), gameId }; }
          catch (cause) { session.recordError(actorId); throw cause; }
        }
        return { room: roomView(playing), gameId };
      });
    },
    dispatch(id, actorId, command, guard) {
      if (command.type !== 'publicClaim' && command.type !== 'reviewDeclaration' && command.type !== 'groupChoiceClock'
        && command.type !== 'privateVisit' && command.type !== 'judgeMadness') return dispatchOwned(id, actorId, command, guard);
      // Authentication and mailbox admission do not acquire a second engine writer.
      // The active ballot operation owns execution, persistence and terminal cleanup.
      return roomOperation<RoomCommandResult>(async accept => {
        const room = await find(id);
        const actor = gameActor(room, actorId, command.type);
        const session = sessions.get(id);
        if (!session || games.disposed) throw new RoomError('invalid-game', 'session unavailable');
        guardAction(id, room, session, actorId, guard);
        if (command.type === 'reviewDeclaration' || command.type === 'groupChoiceClock') {
          assertRoomAction(room, 'game');
          // Review settles a suspended declaration without acquiring its engine writer.
          session.validate(command, actor);
          const result = session.dispatch(command, actor, actorId);
          accept(session.gameId);
          return result;
        }
        const replay = session.declarationReplay(command, actor);
        if (replay) { accept(session.gameId); return replay; }
        assertRoomAction(room, 'game');
        if (command.type === 'publicClaim' && session.supportsDeclarationInterrupt(command.claim)) {
          const result = session.interruptDeclaration(command, actor);
          accept(session.gameId);
          return result;
        }
        if (command.type === 'judgeMadness' && session.supportsMadnessInterrupt()) {
          const result = session.interruptMadness(command, actor);
          accept(session.gameId);
          return result;
        }
        const owned = dispatchOwned(id, actorId, command, guard);
        accept((await owned.accepted).gameId);
        return owned.completed;
      });
    },

    async publicVoiceRoom(id) {
      const room = await find(id);
      const session = sessions.get(id);
      const day = session?.publicVoiceDay;
      const window = room.status === 'playing'
        ? day === undefined ? undefined : session!.gameId + '/' + day
        : room.status === 'closed' ? undefined : room.status;
      if (window === undefined) return undefined;
      return { room: roomView(room), window: room.createdAt + '/' + window };
    },
    async grimoireOperation(id, actorId, operation, grantId, guard) {
      const { room, viewer, session } = await loadSession(id, actorId);
      guardAction(id, room, session, actorId, guard);
      session.grimoireOperation(operation, grantId, viewer, actorId);
    },
    async getGameSnapshot(id, actorId) {
      const { viewer, session } = await loadSession(id, actorId);
      const snapshot = session.snapshot(viewer, actorId);
      return { ...snapshot, busy: writing(id) || snapshot.busy };
    },
    async getGameJournal(id, actorId, afterOffset, epoch, limit) {
      const { viewer, session } = await loadSession(id, actorId);
      return session.journalPage(viewer, { afterOffset, epoch, limit });
    },
    async getSeatHistory(id, actorId, gameId, seat, knownHead) {
      const { room, viewer, session } = await loadSession(id, actorId);
      if (games.disposed || sessions.get(id) !== session || session.gameId !== gameId) {
        throw new RoomError('game-not-started', 'game changed during seat history lookup');
      }
      if (viewer.kind !== 'player' || viewer.seat !== seat) throw new RoomError('forbidden', 'seat history requires its current player');
      const snapshot = session.snapshot(viewer, actorId);
      const names = new Map(session.seatNames.map(({ seat, name }) => [seat, name]));
      for (const member of room.members) if (member.seat !== null) names.set(member.seat, member.displayName);
      const head = session.seatHistoryHead(seat, actorId);
      return { snapshot: { ...snapshot, busy: writing(id) || snapshot.busy }, head,
        names: [...names].map(([seat, name]) => ({ seat, name })), events: knownHead === head ? [] : session.seatHistory(seat, actorId) };
    },
    async getGameView(id, actorId, options = {}) {
      const { viewer, session } = await loadSession(id, actorId);
      return session.project(viewer, options);
    },
    async pendingDecisions(id, actorId) {
      const { viewer, session } = await loadSession(id, actorId);
      if (viewer.kind === 'storyteller') return session.pending;
      if (viewer.kind === 'spectator') return [];
      return session.pending.filter(decision => decision.ownerSeat === viewer.seat);
    },
    async answerDecision(id, actorId, decisionId, answer, guard) {
      const { room, viewer, session } = await loadSession(id, actorId);
      const decision = session.decisionForAnswer(decisionId);
      if (!decision) {
        if (session.closed) throw new RoomError('decision-closed', 'the decision gateway is closed');
        throw new RoomError('decision-not-found', `no pending decision ${String(decisionId)}`);
      }
      guardAction(id, room, session, actorId, guard);
      assertDecisionOwner(viewer, decision);
      try {
        session.answer(decisionId, answer, viewer.kind === 'storyteller');
      } catch (cause) {
        throw toRoomDecisionError(cause);
      }
    },
    async abandonDecision(id, actorId, decisionId) {
      const { viewer, session } = await loadSession(id, actorId);
      const decision = session.pending.find(candidate => candidate.id === decisionId);
      // 放弃是幂等清理：已了结或不存在都当成功，重复清理不报错。
      if (!decision) return;
      assertDecisionOwner(viewer, decision);
      session.abandon(decisionId, viewer.kind === 'storyteller');
    },
    async setVote(id, actorId, voteId, raised, useDeadVote, votesOrGuard, guard) {
      const { room, viewer, session } = await loadSession(id, actorId);
      if (viewer.kind !== 'player') throw new RoomError('forbidden', 'only seated players can vote');
      guardAction(id, room, session, actorId, typeof votesOrGuard === 'object' ? votesOrGuard : guard);
      session.setVote(viewer.seat, voteId, raised, useDeadVote, typeof votesOrGuard === 'number' ? votesOrGuard : undefined);
    },
    async advanceVote(id, actorId, voteId) {
      const { room, session } = await loadSession(id, actorId);
      if (!deps.manualProgression || room.hostId !== actorId) requireStoryteller(room, actorId);
      session.advanceVote(voteId);
    },
    async setStorytellerMode(id, actorId, mode) {
      const { room, session } = await loadSession(id, actorId);
      requireStoryteller(room, actorId);
      if (mode === 'automated') requireAiAccess(room, actorId);
      session.setStorytellerMode(mode);
    },
    async retryStoryteller(id, actorId) {
      const { room, session } = await loadSession(id, actorId);
      requireHost(room, actorId);
      requireAiAccess(room, actorId);
      if (room.storyteller.kind !== 'ai') throw new RoomError('forbidden', 'AI hosting required');
      session.retryStoryteller();
    },

    tick() {
      if (games.disposed) return;
      for (const [id, session] of sessions) {
        const command = session.tick();
        const review = session.automaticMadness();
        if (review && session.supportsMadnessInterrupt()) {
          void session.interruptMadness(review, { kind: 'storyteller' }).catch(() => session.pauseAutomation());
          continue;
        }
        if ((command || review) && !writing(id)) {
          // The storyteller identity is reloaded, then admission and authorization
          // are rechecked through the same public writer as an HTTP command.
          void find(id).then(async room => {
            if (games.disposed || sessions.get(id) !== session || writing(id)) return;
            if (room.storyteller.kind === 'ai') {
              const operation = operate(id, async accept => {
                const latest = await find(id);
                if (latest.storyteller.kind !== 'ai' || sessions.get(id) !== session) throw new RoomError('invalid-game', 'session changed before automatic command');
                const action = review ? session.automaticMadness() : command && { type: command };
                if (!action) { accept(session.gameId); return; } // Already superseded or expired.
                session.validate(action, { kind: 'storyteller' });
                accept(session.gameId);
                await session.dispatch(action, { kind: 'storyteller' });
                if (session.state.status === 'ended') await finishRoom(id, session);
              });
              await operation.completed;
              return;
            }
            if (command && room.storyteller.kind === 'human') await game.dispatch(id, room.storyteller.accountId, { type: command }).completed;
          }).catch(() => { session.pauseAutomation(); });
        }
      }
    },
  };
  return game;
}
