import type { Application } from '@ticktale/communication';
import type { LlmPlayer, LlmPlayerOptions, ModelRequestObserver, PlayerSpeechTiming } from '@ticktale/llm';
import type { RoomView } from '@ticktale/room';
import { createRoomGameUsage, type RoomGameUsage, type RoomGameUsageSummary } from '../../application/services/room-game-usage.js';
import { loadPlayerPresets } from './player-presets.js';
import { createRoomAiMemory } from './room-ai-memory.js';
import { createRoomAiBudget } from './room-ai-delivery.js';
import { createRoomAiPlayers } from './room-ai-players.js';

export interface RoomPlayerBinding {
  readonly roomId: string;
  readonly gameId: string;
  readonly memberId: string;
  readonly ownerId: string;
  readonly onRequest: ModelRequestObserver;
  readonly signal: AbortSignal;
  readonly reserveAttempt: NonNullable<LlmPlayerOptions['reserveAttempt']>;
}

interface ActiveRoom {
  gameId: string;
  usage: RoomGameUsage;
  player?: ReturnType<typeof createRoomAiPlayers>;
  typing: Map<string, number>;
}

export interface RoomAiRuntimeOptions {
  application: Pick<Application, 'request' | 'snapshot' | 'subscribeChatEvents'>;
  readPresets?: typeof loadPlayerPresets;
  createPlayer?: (binding: RoomPlayerBinding) => LlmPlayer;
  onUsage?: (summary: RoomGameUsageSummary) => void;
  now: () => number;
  onFailure: (message: string) => void;
  random?: () => number;
  timing?: PlayerSpeechTiming;
}

/** The host drives this registry on the same clock as the room engine. */
export function createRoomAiRuntime(options: RoomAiRuntimeOptions) {
  const active = new Map<string, ActiveRoom>();
  const retired = new Set<string>();
  let disposed = false;
  let verifiedPresets: ReturnType<typeof loadPlayerPresets> | undefined;
  function bindPresets(gameId: string, members: readonly string[]) {
    try { verifiedPresets = (options.readPresets ?? loadPlayerPresets)(); }
    catch (error) {
      if (!verifiedPresets) throw error;
      options.onFailure('新预设校验失败，本局沿用上一次已验证的预设');
    }
    return verifiedPresets.forGame(gameId, members);
  }
  function stop(roomId: string, gameId: string, reason: RoomGameUsageSummary['reason']) {
    const room = active.get(roomId);
    if (!room || room.gameId !== gameId) return;
    active.delete(roomId);
    retired.add(gameId);
    if (retired.size > 1024) retired.delete(retired.values().next().value!);
    try { room.player?.dispose(); } finally { room.usage.finish(reason); }
  }
  function start(view: RoomView, gameId: string) {
    if (disposed || retired.has(gameId) || active.get(view.id)?.gameId === gameId) return;
    const previous = active.get(view.id);
    if (previous) stop(view.id, previous.gameId, 'restart');
    const bots = view.members.filter(member => member.ai && member.seat !== null);
    if (!bots.length && view.storyteller.kind !== 'ai') return;
    const memberIds = bots.map(member => member.accountId);
    const presets = bots.length ? bindPresets(gameId, memberIds) : undefined;
    const budget = createRoomAiBudget();
    const usage = createRoomGameUsage(view.id, gameId, options.onUsage, presets && {
      version: presets.version, hash: presets.hash, knowledgeVersion: presets.knowledgeVersion,
    }, presets ? budget.statistics : undefined);
    const room: ActiveRoom = { gameId, usage, typing: new Map() };
    active.set(view.id, room);
    const createPlayer = options.createPlayer;
    if (!presets) return;
    const days = new Map<string, number>();
    try {
      if (!createPlayer) throw new Error('AI player factory unavailable');
      const providers = new Map(bots.map(member => [member.accountId as string, createPlayer({
        roomId: view.id, gameId, memberId: member.accountId, ownerId: view.hostId, signal: usage.signal,
        reserveAttempt: (task, id, weight, signal) => budget.admit(member.accountId, days.get(member.accountId) ?? 0, task, id, weight, signal),
        onRequest: (info, origin) => usage.observe(member.accountId, origin?.day ?? days.get(member.accountId) ?? 0)(info, origin),
      })]));
      room.player = createRoomAiPlayers({
        application: options.application, roomId: view.id, budget, presets, memory: createRoomAiMemory(gameId, memberIds),
        players: bots.map(member => ({ id: member.accountId, displayName: member.displayName })),
        player: id => { const player = providers.get(id); if (!player) throw new Error('Unknown AI seat'); return player; },
        onSeatDay: (id, day) => { days.set(id, day); },
        now: options.now, random: options.random, timing: { ...presets.timing, ...options.timing },
        onHumanQuestion: usage.noteHumanQuestion, onHumanResponse: usage.noteHumanResponse,
        onSpeech: usage.noteSpeech, onSpeechOutcome: usage.noteSpeechOutcome, onFailure: options.onFailure,
      });
    } catch (error) { stop(view.id, gameId, 'shutdown'); throw error; }
  }
  return {
    start, stop,
    storytellerBinding(roomId: string, gameId: string) {
      const room = active.get(roomId);
      return room?.gameId === gameId ? room.usage : undefined;
    },
    noteTyping(roomId: string, memberId: string, peer?: string) {
      const room = active.get(roomId);
      if (!room?.player) return;
      const now = options.now();
      const channel = JSON.stringify([memberId, peer]);
      if (now - (room.typing.get(channel) ?? -Infinity) < 2000) return;
      room.typing.set(channel, now);
      room.player.noteHumanTyping(memberId, peer);
    },
    async tick() {
      await Promise.all([...active.values()].map(async room => {
        try { await room.player?.tick(); } catch { if (!disposed) options.onFailure('AI 玩家将在下次时钟重试'); }
      }));
    },
    dispose(reason: 'shutdown' | 'restart' = 'shutdown') {
      if (disposed) return;
      disposed = true;
      for (const [id, room] of active) stop(id, room.gameId, reason);
    },
  };
}
