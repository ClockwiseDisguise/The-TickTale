import type { RoomArchiveObserver } from '@ticktale/room';
import type { AccountServices } from '../accounts/services.js';
import type { Logger } from '../../infrastructure/logger.js';
import { createInMemoryLlmRequestRepository } from '@ticktale/persistence';
import { createGameArchiveRecorder } from './game-archive-recorder.js';
import { createLlmRequestRecorder, type LlmRequestRecorder } from './llm-request-recorder.js';

/** 所有对局共用归档。含游客的联机局仍隔离模型调试数据，且不写个人战绩。 */
export function createRoomRecorders(services: AccountServices, now: () => number, logger: Logger,
  simulator?: Parameters<typeof createGameArchiveRecorder>[3], guestAdmission?: Parameters<typeof createGameArchiveRecorder>[4]) {
  function create(repositories: Pick<AccountServices, 'gameArchive' | 'llmRequests'>) {
    const archive = createGameArchiveRecorder(repositories.gameArchive, now, logger, simulator, guestAdmission);
    const traces = createLlmRequestRecorder(repositories.llmRequests, now, async gameId => {
      logger.error('model request write failed (game ' + gameId + ')');
      await archive.markIncomplete(gameId);
    });
    return { archive, traces };
  }
  const persistent = create(services);
  const temporary = new Map<string, ReturnType<typeof create>>();
  const forGame = (id: string) => temporary.get(id) ?? persistent;
  const joinedGuests = new Set<string>();
  const observer: RoomArchiveObserver = {
    admitted(id, member) {
      if (member.guest) joinedGuests.add(id);
      forGame(id).archive.observer.admitted?.(id, member);
    },
    interrupted: id => forGame(id).archive.observer.interrupted(id),
    journal: (id, entries) => forGame(id).archive.observer.journal(id, entries),
    players: (id, players) => forGame(id).archive.observer.players(id, players),
  };
  const traces: LlmRequestRecorder = {
    bind: actor => forGame(actor.gameId).traces.bind(actor),
    track: (id, task) => forGame(id).traces.track(id, task),
    async flush(id) {
      if (id) return forGame(id).traces.flush(id);
      await Promise.all([persistent, ...temporary.values()].map(store => store.traces.flush()));
    },
  };
  let rewindNextStart = false;
  const archive: ReturnType<typeof createGameArchiveRecorder> = {
    observer,
    beginRewind() { rewindNextStart = true; },
    commitRewind: id => forGame(id).archive.commitRewind(id),
    async start(room, id, starter) {
      if (room.members.some(member => member.guest)) temporary.set(id, create({
        gameArchive: services.gameArchive, llmRequests: createInMemoryLlmRequestRepository(services.gameArchive),
      }));
      const target = forGame(id).archive;
      if (rewindNextStart) {
        target.beginRewind();
        rewindNextStart = false;
      }
      await target.start(room, id, starter);
    },
    chat: event => { if (event.gameId) forGame(event.gameId).archive.chat(event); },
    dealt: (id, deal) => forGame(id).archive.dealt(id, deal),
    progress: (id, label, manual) => forGame(id).archive.progress(id, label, manual),
    action: id => forGame(id).archive.action(id),
    voice: (id, members) => forGame(id).archive.voice(id, members),
    finish: result => forGame(result.gameId).archive.finish(result),
    interrupt: (id, reason) => forGame(id).archive.interrupt(id, reason),
    setDisposalReason(reason) {
      persistent.archive.setDisposalReason(reason);
      for (const store of temporary.values()) store.archive.setDisposalReason(reason);
    },
    markIncomplete: id => forGame(id).archive.markIncomplete(id),
    async flush(id) {
      if (id) return forGame(id).archive.flush(id);
      await Promise.all([persistent, ...temporary.values()].map(store => store.archive.flush()));
    },
    async dispose() {
      await Promise.all([persistent, ...temporary.values()].map(store => store.archive.dispose()));
      temporary.clear();
      joinedGuests.clear();
    },
  };
  return { archive, traces, isGuest: (id: string) => temporary.has(id) || joinedGuests.has(id),
    release: (id: string) => { joinedGuests.delete(id); temporary.delete(id); } };
}
