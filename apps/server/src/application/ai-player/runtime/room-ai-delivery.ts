import type { Application, ChatEvent } from '@ticktale/communication';
import type { PlayerChatSpeaker } from '@ticktale/llm/player';
import type { SnapshotDto } from '@ticktale/protocol';
import { playerTiming, type PlayerTiming } from './player-timing.js';
import { createPrivateFloor } from './private-floor.js';
import type { RoomAiBudget } from './room-ai-budget.js';
import { createRoomAiChannels, phaseKey, publicWindow, type RoomSpeechSeat } from './room-ai-channels.js';
import { createRoomSpeechQueue } from './room-ai-speech-queue.js';
import { createRoomAiSpeechScheduler } from './room-ai-speech-scheduler.js';
import type { SpeechCompletion, SpeechScheduled } from './speech-types.js';
import type { TurnObserver } from './turn-audit.js';

export type { RoomSpeechSeat } from './room-ai-channels.js';

type DirectEvent = {
  seq: number; senderId: string; recipientId: string; displayName: string; at: number;
  window: string | NonNullable<ChatEvent['position']>;
};

export function createRoomAiDelivery(options: {
  application: Pick<Application, 'bindSeatChat' | 'subscribeChatEvents'>;
  roomId: string;
  gameId: string;
  seats: ReadonlyMap<string, RoomSpeechSeat>;
  budget: RoomAiBudget;
  now?: () => number;
  random?: () => number;
  timing?: PlayerTiming;
  isNominationActive?: () => boolean;
  onFailure?: (message: string) => void;
  onSchedule?: (event: SpeechScheduled) => void;
  onComplete?: (event: SpeechCompletion) => void;
  onSpeechTrace?: TurnObserver;
}) {
  const { application, roomId, gameId, seats, budget, now = Date.now, random = Math.random, timing = playerTiming } = options;
  let disposed = false;
  let drained: Promise<void> | undefined;
  const requestDays = new Map<string, number>();
  const directEvents: DirectEvent[] = [];
  let evilEvent: { seq: number; phase: string; at: number; listeners: readonly string[] } | undefined;
  let newestEvilSeq = 0;
  const evilTurns = new Map<string, string>();
  const newestDirectSeq = new Map<string, number>();
  const directTurns = new Map<string, string>();

  const queue = createRoomSpeechQueue({
    now, random, timing,
    onReceiptTimeout(requestId, playerId, operationId) {
      scheduler.release(requestId, playerId, requestDays.get(requestId));
      options.onFailure?.('AI 玩家发言回执超时，已释放频道，等待核对操作 ' + operationId);
    },
    onComplete(event) {
      requestDays.delete(event.requestId);
      scheduler.complete(event, disposed);
      privateFloor.complete(event);
      options.onComplete?.(event);
    },
  });
  const channels = createRoomAiChannels({
    application, roomId, gameId, budget, now, timing, onSpeechTrace: options.onSpeechTrace,
    onSchedule(event, day) {
      requestDays.set(event.requestId, day);
      try { options.onSchedule?.(structuredClone(event)); }
      catch { /* Observers cannot change scheduling. */ }
    },
  }, queue);
  const scheduler = createRoomAiSpeechScheduler({ seats, budget, now, random, timing,
    isNominationActive: options.isNominationActive }, channels, queue);
  const privateFloor = createPrivateFloor({ seats, budget, now, timing }, channels, queue);
  const { active, schedule, requestId } = channels;

  function speaker(snapshot: SnapshotDto, accountId: string, displayName: string): PlayerChatSpeaker {
    const storyteller = snapshot.room.storyteller;
    if (storyteller.kind === 'human' && storyteller.accountId === accountId) {
      return { kind: 'storyteller', id: accountId, name: displayName };
    }
    return snapshot.room.members.find(member => member.accountId === accountId)?.seat ??
      { kind: 'spectator', id: accountId, name: displayName };
  }

  function observeChat(event: ChatEvent) {
    if (event.roomId !== roomId || event.gameId !== gameId) return;
    if (event.receipt) queue.observe(event.receipt);
    if (disposed) return;
    if (event.channel === 'public' && scheduler.observeReceipt(event)) return;
    const { sender, recipient, seq } = event.entry;
    if (event.channel !== 'evil' && !seats.has(sender.accountId)) privateFloor.noteHuman(sender.accountId);
    // The committed position and recipient list survive a temporary seat-cache outage.
    if (event.channel === 'public' && !event.receipt && event.position?.phase === 'day' &&
      event.recipients.some(id => seats.has(id))) scheduler.notePublicTurn(event.position.day, seq, sender.accountId);
    const recipientId = recipient?.accountId;
    if (event.channel === 'direct') {
      if (!recipientId || !event.recipients.includes(recipientId)) return;
      const view = active(seats.get(recipientId))?.snapshot;
      const member = view?.room.members.find(row => row.accountId === sender.accountId);
      if (!view || !member) return;
      const key = JSON.stringify([sender.accountId, recipientId]);
      if (seq <= (newestDirectSeq.get(key) ?? 0)) return;
      newestDirectSeq.set(key, seq);
      privateFloor.noteDirect(event.position?.day ?? view.game.dayNumber, sender.accountId, recipientId);
      // 切日时消息可能先于座位刷新。只保留投递位置，下一次轮询后再核对，不缓存私聊正文。
      const window = event.position && (view.game.dayNumber !== event.position.day || view.game.phase !== event.position.phase)
        ? event.position : phaseKey(view.game);
      if (!member.ai && typeof window === 'string') queue.noteHumanMessage(sender.accountId, recipientId);
      directEvents.push({ seq, senderId: sender.accountId, displayName: sender.displayName, recipientId, window, at: now() });
      return;
    }
    const listeners = event.recipients.flatMap(id => {
      const entry = active(seats.get(id));
      const game = entry?.snapshot.game;
      if (!entry || !game || (event.position && (game.dayNumber !== event.position.day || game.phase !== event.position.phase))) return [];
      return [entry];
    });
    const view = listeners[0]?.snapshot;
    const senderMember = view?.room.members.find(member => member.accountId === sender.accountId);
    if (!view || !senderMember) return;

    if (event.channel === 'evil') {
      // The proactive exchange advances only on its own verified receipt.
      if (senderMember.ai || seq <= newestEvilSeq) return;
      newestEvilSeq = seq;
      privateFloor.noteEvil(view.game.dayNumber);
      evilEvent = { seq, phase: phaseKey(view.game), at: now(),
        listeners: listeners.filter(row => row.seat.actor.id !== sender.accountId).map(row => row.seat.actor.id) };
      queue.noteEvilMessage();
    } else if (publicWindow(view.game)) {
      const phase = phaseKey(view.game);
      const wake = { seq, phase, senderId: sender.accountId, senderSeat: senderMember.seat ?? undefined,
        ai: !!senderMember.ai, text: event.entry.body, listeners: listeners.map(row => row.seat.actor.id), at: now() };
      if (wake.ai && event.receipt) return;
      if (!event.position) scheduler.notePublicTurn(view.game.dayNumber, seq, sender.accountId);
      scheduler.observeWake(wake);
    }
  }
  const unsubscribe = application.subscribeChatEvents(observeChat);

  function scheduleEvil() {
    const event = evilEvent;
    evilEvent = undefined;
    if (!event || now() >= event.at + timing.optionalTurnDeadlineMs) return;
    for (const playerId of event.listeners) {
      const entry = active(seats.get(playerId));
      const group = entry?.snapshot.game.evilChat;
      if (!entry || !group || phaseKey(entry.snapshot.game) !== event.phase) continue;
      const opportunityId = JSON.stringify(['evil', event.seq]);
      const id = schedule(entry, opportunityId, { kind: 'speech', channel: 'evil', trigger: 'reply',
        prompt: `在邪恶方群组内回复最近的人类消息。首日固定成员：${group.members.map(member => member.displayName).join('、')}；说书人可查看。此频道的群内计划仅群成员可见，勿将其当作公开发言。` },
      { channel: 'evil' }, 'human-private-chat');
      if (id) {
        const previous = evilTurns.get(playerId);
        if (previous) queue.cancel(previous, 'human_interrupt');
        evilTurns.set(playerId, id);
        break;
      }
    }
  }

  function scheduleDirect(events: readonly DirectEvent[]) {
    for (const event of events) {
      const entry = active(seats.get(event.recipientId));
      if (!entry || now() >= event.at + timing.optionalTurnDeadlineMs) continue;
      const { game, room } = entry.snapshot;
      const sender = room.members.find(member => member.accountId === event.senderId);
      if (!sender) continue;
      if (typeof event.window === 'string') {
        if (phaseKey(game) !== event.window) continue;
      } else {
        if (game.dayNumber !== event.window.day || game.phase !== event.window.phase) continue;
        if (!sender.ai) queue.noteHumanMessage(event.senderId, event.recipientId);
      }
      const opportunityId = JSON.stringify(['direct', event.senderId, event.recipientId, event.seq]);
      const id = requestId(event.recipientId, opportunityId);
      if (sender.ai && !budget.replyWhisper(game.dayNumber, event.recipientId, event.senderId, id)) continue;
      const to = speaker(entry.snapshot, event.senderId, event.displayName);
      if (schedule(entry, opportunityId, { kind: 'speech', channel: 'direct', trigger: 'reply', to },
        { channel: 'direct', peerAccountId: event.senderId }, sender.ai ? 'ai-private-chat' : 'human-private-chat')) {
        const key = JSON.stringify([event.senderId, event.recipientId]);
        const previous = directTurns.get(key);
        if (previous) queue.cancel(previous, sender.ai ? 'prefetch_superseded' : 'human_interrupt');
        directTurns.set(key, id);
      }
    }
  }

  return {
    tick() {
      if (disposed) return;
      scheduleEvil();
      scheduleDirect(directEvents.splice(0));
      scheduler.tick();
      privateFloor.tick(scheduler.canWhisper());
      queue.tick();
    },
    noteHumanTyping(sender?: string, _peer?: string) {
      if (sender) privateFloor.noteHuman(sender);
    },
    reconcile: queue.reconcile,
    pendingReceipts: queue.pendingReceipts,
    dispose() {
      if (drained) return drained;
      disposed = true;
      const settled = queue.dispose();
      drained ??= settled.then(unsubscribe);
      directEvents.length = 0;
      evilEvent = undefined;
      evilTurns.clear();
      newestDirectSeq.clear();
      directTurns.clear();
      requestDays.clear();
      scheduler.clear();
      return drained;
    },
  };
}
