import type { RoomArchiveObserver, RoomView } from '@ticktale/room';
import type { GameId } from '@ticktale/core';
import type { AccountServices } from '../accounts/services.js';
import type { Logger } from '../../infrastructure/logger.js';
import { createMemoryRecordRepositories } from '../../infrastructure/record-repositories.js';
import { createGameArchiveRecorder } from './game-archive-recorder.js';
import { createLlmRequestRecorder, type LlmRequestRecorder } from './llm-request-recorder.js';

/** 在开始写档前按本局成员确定存储位置。此后即使游客退出、转让房主，也不会改写为正式局。 */
export function createRoomRecorders(services: AccountServices, now: () => number, logger: Logger,
  simulator?: { id: string; displayName: string; live?: boolean }) {
  function create(repositories: Pick<AccountServices, 'gameArchive' | 'llmRequests'>) {
    const archive = createGameArchiveRecorder(repositories.gameArchive, now, logger, simulator);
    const traces = createLlmRequestRecorder(repositories.llmRequests, now, async gameId => {
      logger.error('model request write failed (game ' + gameId + ')');
      await archive.markIncomplete(gameId);
    });
    return { archive, traces };
  }
  const persistent = create(services);
  const temporary = new Map<string, ReturnType<typeof create>>();
  const forGame = (id: string) => temporary.get(id) ?? persistent;
  const observer: RoomArchiveObserver = {
    interrupted: id => forGame(id).archive.interrupt(id),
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
  const archive: ReturnType<typeof createGameArchiveRecorder> = {
    observer,
    async start(room: RoomView, id: GameId) {
      if (room.members.some(member => member.guest)) temporary.set(id, create(createMemoryRecordRepositories()));
      await forGame(id).archive.start(room, id);
    },
    chat: event => { if (event.gameId) forGame(event.gameId).archive.chat(event); },
    finish: result => forGame(result.gameId).archive.finish(result),
    interrupt: observer.interrupted,
    markIncomplete: id => forGame(id).archive.markIncomplete(id),
    async flush(id) {
      if (id) return forGame(id).archive.flush(id);
      await Promise.all([persistent, ...temporary.values()].map(store => store.archive.flush()));
    },
    async dispose() {
      await Promise.all([persistent, ...temporary.values()].map(store => store.archive.dispose()));
      temporary.clear();
    },
  };
  return { archive, traces, isTemporary: (id: string) => temporary.has(id), release: (id: string) => temporary.delete(id) };
}
