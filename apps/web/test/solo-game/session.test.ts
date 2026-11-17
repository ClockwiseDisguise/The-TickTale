import { describe, expect, it } from 'vitest';
import type { ChatMessagePayloadDto, SoloGameOperation, SoloGameResponse, SoloGameState } from '@ticktale/protocol';
import { SoloGameSession } from '../../src/features/solo-game/session';
import { createRemoteAdapter } from '../../src/features/game/adapter/createRemoteAdapter';
import { networkSnapshot, profile } from '../fixtures/snapshots';

function state(id = 'solo-one', cursor = 0, events: ChatMessagePayloadDto[] = []): SoloGameState {
  const snapshot = networkSnapshot();
  return { id, playerId: profile.id, clockNow: 1_000, chatCursor: cursor, chatEvents: events,
    snapshot: { ...snapshot, configuration: undefined, room: { ...snapshot.room, storyteller: { kind: 'ai' }, members: [{ accountId: profile.id, displayName: profile.displayName, seat: 1, joinedAt: 1 }] } } };
}
const message = (seq: number): ChatMessagePayloadDto => ({ gameId: 'game-one', channel: 'public', entry: { seq, at: 1000, sender: { accountId: 'ai-2', displayName: '玩家2' }, body: `消息${seq}` } });
function deferred() { let resolve!: (value: SoloGameResponse) => void; const promise = new Promise<SoloGameResponse>(done => { resolve = done; }); return { promise, resolve }; }

describe('solo game transport', () => {
  it('sends the real player request envelope and the delivered chat cursor without a selectable actor', async () => {
    const operations: SoloGameOperation[] = [];
    const session = new SoloGameSession(state('solo-one', 7), async (_id, operation) => { operations.push(operation); return { state: state('solo-one', 7), result: { accepted: true } }; });
    const connection = session.connectionFactory()('731204', () => {}, () => {}, () => {});
    const result = await connection.request({ type: 'game.start', payload: { roomId: '731204' } });
    expect(operations).toEqual([{ type: 'request', afterChat: 7, request: { kind: 'request', version: 7, requestId: expect.any(String), type: 'game.start', payload: { roomId: '731204' } } }]);
    expect(result).toEqual({ accepted: true });
    session.dispose();
  });

  it('delivers overlapping chat only once while a delayed snapshot cannot roll the room back', async () => {
    const slow = deferred(); const fast = deferred(); let calls = 0;
    const session = new SoloGameSession(state(), () => ++calls === 1 ? slow.promise : fast.promise);
    const snapshots: number[] = []; const messages: string[] = [];
    const connection = session.connectionFactory()('731204', next => snapshots.push(next.serverTime), () => {}, () => {}, undefined, event => messages.push(event.entry.body));
    await Promise.resolve();
    const poll = session.refresh();
    const command = connection.request({ type: 'session.get', payload: { roomId: '731204' } });
    fast.resolve({ state: { ...state('solo-one', 2, [message(1), message(2)]), snapshot: { ...state().snapshot, serverTime: 3_000 } } }); await command;
    slow.resolve({ state: { ...state('solo-one', 1, [message(1)]), snapshot: { ...state().snapshot, serverTime: 2_000 } } }); await poll;
    expect(messages).toEqual(['消息1', '消息2']);
    expect(snapshots).toEqual([1_000, 3_000]);
    expect(session.getSnapshot().state.chatCursor).toBe(2);
    session.dispose();
  });

  it('forwards polling events through the real adapter chat subscription', async () => {
    const initial = state();
    initial.snapshot.game = { id: 'game-one', lifecycle: 'running', busy: false, phase: 'day', dayNumber: 1, players: [{ seat: 1, alive: true }], actions: [], decisions: [], journalHead: 0, journalEpoch: 'game-one', voting: null, nominations: [], pendingExecution: null, executionResolved: false, verdict: null, self: { seat: 1, role: 'empath', alignment: 'good' } };
    const session = new SoloGameSession(initial, async (_id, operation) => ({ state: { ...initial, chatCursor: 1, chatEvents: [message(1)] }, result: operation.type === 'request' && operation.request.type === 'session.journal' ? { entries: [], nextOffset: 0, hasMore: false, epoch: 'game-one' } : undefined }));
    const adapter = createRemoteAdapter({ id: '731204', title: '单人对局', mode: 'created', viewer: 'player', profile }, () => {}, { connectionFactory: session.connectionFactory(), now: session.now });
    const delivered: string[] = [];
    const unsubscribe = adapter.subscribe(() => {});
    adapter.chat!.subscribe(event => delivered.push(event.entry.body));
    await Promise.resolve(); await session.refresh();
    expect(delivered).toEqual(['消息1']);
    unsubscribe(); adapter.dispose?.(); session.dispose();
  });

  it('resets the cursor on restart and ignores old and disposed responses', async () => {
    const stale = deferred(); const late = deferred(); const operations: SoloGameOperation[] = [];
    const session = new SoloGameSession(state('solo-one', 8), async (_id, operation) => {
      operations.push(operation);
      if (operation.type === 'restart') return { state: state('solo-two') };
      return operations.length === 1 ? stale.promise : late.promise;
    });
    const events: string[] = [];
    const connection = session.connectionFactory()('731204', () => {}, () => {}, () => {}, undefined, event => events.push(event.entry.body));
    const first = session.refresh(); await session.restart();
    stale.resolve({ state: state('solo-one', 9, [message(1)]) }); await first;
    expect(session.getSnapshot().state.id).toBe('solo-two');
    const second = session.refresh();
    expect(operations.at(-1)).toEqual({ type: 'snapshot', afterChat: 0 });
    connection.dispose(); session.dispose();
    late.resolve({ state: state('solo-two', 1, [message(1)]) }); await second;
    expect(events).toEqual([]);
  });

  it('deduplicates concurrent polls and recovers connection status after a failure', async () => {
    const response = deferred(); let fail = false; let calls = 0;
    const session = new SoloGameSession(state(), async () => { calls++; if (fail) throw new Error('连接中断'); return response.promise; });
    const statuses: string[] = [];
    session.connectionFactory()('731204', () => {}, status => statuses.push(status), () => {});
    const first = session.refresh(); const second = session.refresh();
    expect(first).toBe(second); expect(calls).toBe(1);
    response.resolve({ state: state() }); await first;
    fail = true; await expect(session.refresh()).rejects.toThrow('连接中断');
    expect(statuses.at(-1)).toBe('disconnected');
    fail = false; await session.refresh();
    expect(statuses.at(-1)).toBe('connected');
    expect(session.getSnapshot().error).toBe('');
    session.dispose();
  });

  it('does not let an older failed poll disconnect a newer successful command', async () => {
    let reject!: (failure: Error) => void;
    const old = new Promise<SoloGameResponse>((_resolve, fail) => { reject = fail; });
    const session = new SoloGameSession(state(), async (_id, operation) => operation.type === 'snapshot' ? old : { state: state() });
    const statuses: string[] = [];
    const connection = session.connectionFactory()('731204', () => {}, status => statuses.push(status), () => {});
    const poll = session.refresh();
    await connection.request({ type: 'game.start', payload: { roomId: '731204' } });
    reject(new Error('旧连接超时'));
    await expect(poll).rejects.toThrow('旧连接超时');
    expect(session.getSnapshot().error).toBe('');
    expect(statuses.at(-1)).toBe('connected');
    session.dispose();
  });

  it.each(['initial', 'refresh'] as const)('stops %s connection delivery immediately when its snapshot listener disposes the session', async phase => {
    const session = new SoloGameSession(state('solo-one', 1, [message(1)]), async () => ({ state: state() }));
    const statuses: string[] = []; const events: string[] = [];
    let snapshots = 0;
    session.connectionFactory()('731204', () => { if (++snapshots === (phase === 'initial' ? 1 : 2)) session.dispose(); }, status => statuses.push(status), () => {}, undefined, event => events.push(event.entry.body));
    await Promise.resolve();
    if (phase === 'refresh') { statuses.length = 0; events.length = 0; await session.refresh(); }
    expect(statuses).toEqual([]);
    expect(events).toEqual([]);
  });
});

it('throttles typing without blocking refresh or consuming response chat cursors', async () => {
  let now = 0; const operations: SoloGameOperation[] = [];
  const pending = deferred();
  const session = new SoloGameSession(state(), async (_id, operation) => {
    operations.push(operation);
    return operation.type === 'typing' ? pending.promise : { state: state() };
  }, () => now);
  session.notePublicTyping(); session.notePublicTyping();
  now = 2999; session.notePublicTyping();
  await session.refresh();
  expect(operations).toEqual([{ type: 'typing', channel: 'public' }, { type: 'snapshot', afterChat: 0 }]);
  now = 3000; session.notePublicTyping();
  expect(operations.filter(op => op.type === 'typing')).toHaveLength(2);
  pending.resolve({ state: state('solo-one', 99, [message(99)]) });
  await Promise.resolve();
  expect(session.getSnapshot().state.chatCursor).toBe(0);
  session.dispose(); now = 6000; session.notePublicTyping();
  expect(operations.filter(op => op.type === 'typing')).toHaveLength(2);
});
it('silently tolerates typing failures and resets throttling on restart', async () => {
  const operations: SoloGameOperation[] = [];
  const session = new SoloGameSession(state(), async (_id, operation) => {
    operations.push(operation);
    if (operation.type === 'typing') throw new Error('typing lost');
    return { state: state('solo-two') };
  }, () => 0);
  session.notePublicTyping(); await Promise.resolve();
  expect(session.getSnapshot().error).toBe('');
  await session.restart(); session.notePublicTyping(); await Promise.resolve();
  expect(operations.filter(op => op.type === 'typing')).toHaveLength(2);
  expect(session.getSnapshot().error).toBe('');
});
