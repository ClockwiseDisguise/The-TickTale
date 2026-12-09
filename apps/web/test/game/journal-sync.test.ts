// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SnapshotDto, JournalPageDto } from '@ticktale/protocol';
import type { RoomEntry } from '../../src/shared/types';
import { networkSnapshot } from '../fixtures/snapshots';
import { journalEntry } from '../fixtures/journal';
const transport = vi.hoisted(() => ({ request: vi.fn(), receive: (_: SnapshotDto) => {}, status: (_: 'connected' | 'disconnected' | 'connecting') => {} }));
vi.mock('../../src/shared/network', () => ({ Connection: class {
  constructor(_room: string, receive: typeof transport.receive, status: typeof transport.status) { transport.receive = receive; transport.status = status; }
  request = transport.request; dispose() {}
} }));
import { createRemoteAdapter } from '../../src/features/game/adapter/createRemoteAdapter';
const room: RoomEntry = { id: 'journal-room', title: '日志', viewer: 'player', mode: 'joined', profile: { id: 'p1', username: 'p1', displayName: '玩家1', email: '', createdAt: 1 } };
const adapters: ReturnType<typeof createRemoteAdapter>[] = [];
const entry = (seq: number) => journalEntry(seq, { type: 'phase.changed', phase: 'day', stage: 'dawn' });
function state(epoch = 'game:seat1', head = 1): SnapshotDto {
  const next = networkSnapshot();
  next.room.id = room.id;
  next.room.members[1]!.accountId = 'p1';
  next.game = { actions: [], id: 'game', lifecycle: 'running', busy: false, phase: 'night', dayNumber: 0, players: [{ seat: 1, alive: true }], self: { seat: 1, role: 'chef', alignment: 'good' }, journalHead: head, journalEpoch: epoch, decisions: [], voting: null, nominations: [], pendingExecution: null, executionResolved: false, verdict: null };
  return next;
}
function start() { const adapter = createRemoteAdapter(room); adapters.push(adapter); adapter.subscribe(() => {}); transport.status('connected'); return adapter; }
function pending() {
  const requests: Array<{ afterOffset: number; epoch: string; resolve: (page: JournalPageDto) => void; reject: (error: Error) => void }> = [];
  transport.request.mockImplementation((request: { type: string; payload: { afterOffset: number; epoch: string } }) => {
    if (request.type !== 'session.journal') return Promise.resolve({ accepted: true });
    return new Promise<JournalPageDto>((resolve, reject) => requests.push({ ...request.payload, resolve, reject }));
  });
  return requests;
}
beforeEach(() => { sessionStorage.clear(); transport.request.mockReset(); });
afterEach(() => { adapters.splice(0).forEach(adapter => adapter.dispose?.()); vi.useRealTimers(); });

it('appends a changed identity without replacing earlier personal logs or their recorded roles', async () => {
  const requests = pending();
  const adapter = start();
  const before = state('game:seat1', 2);
  before.game!.self = { seat: 1, role: 'scarlet-woman', alignment: 'evil' };
  const initial = journalEntry(1, { type: 'information.received', recipientSeat: 1, channel: 'setup', displayRole: 'scarlet-woman', actualMessage: { type: 'identity', role: 'scarlet-woman', alignment: 'evil' } });
  const recognition = journalEntry(2, { type: 'information.received', recipientSeat: 1, channel: 'setup', displayRole: 'scarlet-woman', actualMessage: { type: 'evilRecognition', demon: { seat: 5 }, minions: [{ seat: 1 }] } });
  transport.receive(before);
  requests[0]!.resolve({ entries: [initial, recognition], epoch: 'game:seat1', head: 2, hasMore: false });
  await vi.waitFor(() => expect(adapter.getSnapshot().journal).toHaveLength(2));
  const after = state('game:seat1', 3);
  after.game!.self = { seat: 1, role: 'imp', alignment: 'evil' };
  transport.receive(after);
  await vi.waitFor(() => expect(requests).toHaveLength(2));
  expect(requests[1]!.afterOffset).toBe(2);
  const changed = journalEntry(3, { type: 'information.received', recipientSeat: 1, channel: 'setup', displayRole: 'scarlet-woman', actualMessage: { type: 'identity', role: 'imp', alignment: 'evil' } }, { day: 1, phase: 'day' });
  requests[1]!.resolve({ entries: [changed], epoch: 'game:seat1', head: 3, hasMore: false });
  await vi.waitFor(() => expect(adapter.getSnapshot().journal).toEqual([initial, recognition, changed]));
  expect(adapter.getSnapshot().myRole?.roleId).toBe('Imp');
  expect(adapter.getSnapshot().nightInformation?.map(info => [info.sourceRoleId, info.roleId])).toEqual([
    ['Scarletwoman', 'Scarletwoman'], ['Scarletwoman', undefined], ['Imp', 'Imp'],
  ]);
});

it('reloads the revealed epoch with progress and reconstructs Drunk perception from the recorded identity receipt', async () => {
  const requests = pending();
  const adapter = start();
  transport.receive(state());
  requests[0]!.resolve({ entries: [entry(1)], epoch: 'game:seat1', head: 1, hasMore: false });
  await vi.waitFor(() => expect(adapter.getSnapshot().journal).toHaveLength(1));
  const ended = state('game:revealed', 2);
  ended.game = { ...ended.game!, lifecycle: 'ended', players: [{ seat: 1, alive: true, role: 'drunk', alignment: 'good' }], verdict: { winner: 'good', reason: 'all-demons-dead' } };
  transport.receive(ended);
  expect(adapter.getSnapshot().journal).toEqual([]);
  expect(adapter.getSnapshot().journalStatus?.loading).toBe(true);
  expect(requests[1]).toMatchObject({ afterOffset: 0, epoch: 'game:revealed' });
  requests[1]!.resolve({ entries: [journalEntry(4, { type: 'information.received', recipientSeat: 1, channel: 'setup', displayRole: 'empath', actualMessage: { type: 'identity', role: 'empath', alignment: 'good' } })], epoch: 'game:revealed', head: 2, hasMore: true });
  await vi.waitFor(() => expect(requests).toHaveLength(3));
  expect(adapter.getSnapshot().seats[0]).toMatchObject({ revealedRole: 'Drunk', perceivedReveal: 'Empath' });
  expect(adapter.getSnapshot().journalStatus?.loading).toBe(true);
  requests[2]!.resolve({ entries: [journalEntry(9, { type: 'game.ended', winner: 'good', reason: 'all-demons-dead' })], epoch: 'game:revealed', head: 2, hasMore: false });
  await vi.waitFor(() => expect(adapter.getSnapshot().journalStatus?.loading).toBe(false));
  expect(adapter.getSnapshot().journal.map(entry => entry.seq)).toEqual([4, 9]);
});

it('uses the sole v5 request and preserves append-only delivery order rather than raw seq order', async () => {
  const requests = pending(); const adapter = start(); transport.receive(state('game:truth', 3));
  expect(requests.map(({ afterOffset, epoch }) => ({ afterOffset, epoch }))).toEqual([{ afterOffset: 0, epoch: 'game:truth' }]);
  transport.receive(state('game:truth', 3)); expect(requests).toHaveLength(1);
  requests[0]!.resolve({ entries: [entry(9), entry(2)], epoch: 'game:truth', head: 3, hasMore: true });
  await vi.waitFor(() => expect(requests).toHaveLength(2));
  expect(requests[1]!.afterOffset).toBe(2);
  requests[1]!.resolve({ entries: [entry(5)], epoch: 'game:truth', head: 3, hasMore: false });
  await vi.waitFor(() => expect(adapter.getSnapshot().journal.map(e => e.seq)).toEqual([9, 2, 5]));
});

it.each(['resolve', 'reject'] as const)('wipes a shrinking scope immediately and resumes the new generation after obsolete %s', async finish => {
  const requests = pending(); const adapter = start(); transport.receive(state('game:truth', 2));
  expect(requests).toHaveLength(1);
  requests[0]!.resolve({ entries: [entry(1)], epoch: 'game:truth', head: 2, hasMore: true });
  await vi.waitFor(() => expect(requests).toHaveLength(2));
  transport.receive(state('game:public', 1));
  expect(adapter.getSnapshot().journal).toEqual([]);
  expect(requests).toHaveLength(2);
  if (finish === 'resolve') requests[1]!.resolve({ entries: [entry(99)], epoch: 'game:truth', head: 2, hasMore: false });
  else requests[1]!.reject(new Error('obsolete authority failure'));
  await vi.waitFor(() => expect(requests).toHaveLength(3));
  expect(adapter.getSnapshot().network.error).toBeUndefined();
  expect(requests[2]).toMatchObject({ afterOffset: 0, epoch: 'game:public' });
  requests[2]!.resolve({ entries: [entry(4)], epoch: 'game:public', head: 1, hasMore: false });
  await vi.waitFor(() => expect(adapter.getSnapshot().journal.map(e => e.seq)).toEqual([4]));
});

it('treats a changed response epoch as page zero and ignores lagging snapshots for its predecessor', async () => {
  const requests = pending(); const adapter = start(); transport.receive(state('game:seat1', 2));
  expect(requests).toHaveLength(1);
  requests[0]!.resolve({ entries: [entry(1)], epoch: 'game:seat1', head: 2, hasMore: true });
  await vi.waitFor(() => expect(requests).toHaveLength(2));
  requests[1]!.resolve({ entries: [entry(8)], epoch: 'game:revealed', head: 2, hasMore: true });
  await vi.waitFor(() => expect(requests).toHaveLength(3));
  expect(adapter.getSnapshot().journal.map(e => e.seq)).toEqual([8]);
  expect(requests[2]).toMatchObject({ afterOffset: 1, epoch: 'game:revealed' });
  transport.receive(state('game:seat1', 2));
  expect(adapter.getSnapshot().journal.map(e => e.seq)).toEqual([8]);
  requests[2]!.resolve({ entries: [entry(3)], epoch: 'game:revealed', head: 2, hasMore: false });
  await vi.waitFor(() => expect(adapter.getSnapshot().journal.map(e => e.seq)).toEqual([8, 3]));
  transport.receive(state('game:revealed', 2));
  expect(requests).toHaveLength(3);
});

it('retries the failed current page at the successful offset without another snapshot', async () => {
  vi.useFakeTimers(); const requests = pending(); const adapter = start(); transport.receive(state('game:seat1', 2));
  expect(requests).toHaveLength(1);
  requests[0]!.resolve({ entries: [entry(1)], epoch: 'game:seat1', head: 2, hasMore: true });
  await vi.advanceTimersByTimeAsync(0); expect(requests).toHaveLength(2);
  requests[1]!.reject(new Error('同步中断')); await vi.advanceTimersByTimeAsync(0);
  expect(adapter.getSnapshot().network.error).toBe('同步中断');
  await vi.advanceTimersByTimeAsync(500); expect(requests[2]).toMatchObject({ afterOffset: 1, epoch: 'game:seat1' });
  requests[2]!.resolve({ entries: [entry(2)], epoch: 'game:seat1', head: 2, hasMore: false }); await vi.advanceTimersByTimeAsync(0);
  expect(adapter.getSnapshot().journal.map(e => e.seq)).toEqual([1, 2]); expect(adapter.getSnapshot().network.error).toBeUndefined();
});

it('retries a failed page from the successful offset when an unchanged snapshot arrives before the timer', async () => {
  vi.useFakeTimers();
  const requests = pending(); const adapter = start(); const snapshot = state('game:seat1', 2);
  transport.receive(snapshot);
  requests[0]!.resolve({ entries: [entry(1)], epoch: 'game:seat1', head: 2, hasMore: true });
  await vi.advanceTimersByTimeAsync(0);
  requests[1]!.reject(new Error('同步中断'));
  await vi.advanceTimersByTimeAsync(0);
  expect(adapter.getSnapshot().journal.map(e => e.seq)).toEqual([1]);
  expect(adapter.getSnapshot().network.error).toBe('同步中断');
  transport.receive(structuredClone(snapshot));
  expect(requests).toHaveLength(3);
  expect(requests[2]).toMatchObject({ afterOffset: 1, epoch: 'game:seat1' });
  requests[2]!.resolve({ entries: [entry(2)], epoch: 'game:seat1', head: 2, hasMore: false });
  await vi.advanceTimersByTimeAsync(0);
  expect(adapter.getSnapshot().journal.map(e => e.seq)).toEqual([1, 2]);
  expect(adapter.getSnapshot().network.error).toBeUndefined();
  await vi.advanceTimersByTimeAsync(500);
  expect(requests).toHaveLength(3);
});

it('wipes cached private entries on an authority rejection and waits for authoritative refresh', async () => {
  vi.useFakeTimers(); const requests = pending(); const adapter = start(); transport.receive(state('game:seat1', 2));
  requests[0]!.resolve({ entries: [entry(1)], epoch: 'game:seat1', head: 2, hasMore: true });
  await vi.advanceTimersByTimeAsync(0); expect(adapter.getSnapshot().journal).toHaveLength(1);
  requests[1]!.reject(Object.assign(new Error('已无权限'), { code: 'not-member' }));
  await vi.advanceTimersByTimeAsync(0);
  expect(adapter.getSnapshot().journal).toEqual([]);
  expect(adapter.getSnapshot().network.error).toBe('已无权限');
  await vi.advanceTimersByTimeAsync(20_000); expect(requests).toHaveLength(2);
});
