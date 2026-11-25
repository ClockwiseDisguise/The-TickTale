import { expect, it, vi } from 'vitest';
import { createInitialPlayerState, type PlayerCallOptions, type SpeechAnswer } from '@ticktale/llm/player';
import { createRoomSpeechQueue } from '../../src/application/ai-player/runtime/room-ai-speech-queue.js';
import { createSeatTurns, type TurnReceipt } from '../../src/application/ai-player/runtime/room-ai-turns.js';
import type { SpeechCompletion, SpeechRequest } from '../../src/application/ai-player/runtime/speech-types.js';

const flush = () => new Promise<void>(resolve => setImmediate(resolve));
const initialState = createInitialPlayerState([2, 3], { cardId: 'pink-elf' });
const scope = { seats: [1, 2, 3], roleIds: ['imp'] };
function output(call: PlayerCallOptions, answer: SpeechAnswer = { say: ['线索。'] }) {
  return { gameId: call.gameId, playerId: call.playerId, requestId: call.requestId, answer,
    update: { strategy: { note: call.requestId }, persona: { mood: { kind: 'eager' as const } } } };
}
function fixture() {
  let now = 0, revision = 'first', eligible = true;
  const queueTime = () => now;
  const completed: SpeechCompletion[] = [];
  const queue = createRoomSpeechQueue({ now: queueTime, random: () => 0, onComplete: item => completed.push(item) });
  const turns = new Map(['a', 'b', 'c'].map(playerId => [playerId,
    createSeatTurns({ gameId: 'g', playerId, scope, initialState, now: queueTime })]));
  const sends: { id: string; at: number; say: string }[] = [];
  const request = (id: string, playerId = 'a', overrides: Partial<SpeechRequest> = {}): SpeechRequest => ({
    opportunityId: id, requestId: id, playerId, deadlineAt: 30_000, requestTask: 'public-chat', turns: turns.get(playerId)!,
    task: { kind: 'speech', trigger: 'opening', channel: 'public' }, route: { channel: 'public' },
    refresh: async () => {}, valid: () => eligible, tailValid: () => eligible, revision: () => revision,
    generate: async (_, call) => output(call),
    write: async (say, canPublish, operationId) => {
      if (!canPublish()) return 'rejected';
      sends.push({ id, at: now, say });
      const route = overrides.route;
      return { gameId: 'g', playerId, operationId, accepted: true, channel: route?.channel ?? 'public',
        ...(route?.channel === 'direct' ? { peerAccountId: route.peerAccountId } : {}), entryId: 'entry', seq: 1 };
    },
    lookup: async () => 'unknown', ...overrides,
  });
  const at = async (time: number) => { now = time; queue.tick(); await flush(); };
  return { queue, at, request, completed, sends, turns, changeFacts: () => { revision = 'second'; }, changePhase: () => { eligible = false; } };
}

it('prepares a full detached draft early and commits it once after the opening delay', async () => {
  const f = fixture();
  let draft: ReturnType<typeof output> | undefined;
  const request = f.request('open', 'a', { generate: async (_, call) => (draft = output(call)) });
  expect(f.queue.schedule(request)).toBe(true);
  expect(f.queue.schedule({ ...request, requestId: 'duplicate' })).toBe(false);
  await f.at(0);
  expect(draft).toBeDefined();
  expect(f.completed).toEqual([]);
  draft!.update.strategy.note = 'mutation';
  await f.at(799);
  expect(f.sends).toEqual([]);
  await f.at(800);
  expect(f.sends).toEqual([{ id: 'open', at: 800, say: '线索。' }]);
  expect(f.completed).toMatchObject([{ kind: 'speech-ready', requestId: 'open', result: { update: { strategy: { note: 'open' }, persona: { mood: { kind: 'eager' } } } } }]);
  expect(f.turns.get('a')!.read()).toMatchObject({ revision: 1, state: { strategy: { note: 'open' }, persona: { mood: { kind: 'eager' } } } });
});

it('enforces public spacing and same-seat cooldown while allowing a silent update without cooldown', async () => {
  const f = fixture();
  f.queue.schedule(f.request('silent', 'a', { generate: async (_, call) => output(call, { silent: true }) }));
  await f.at(0);
  expect(f.completed).toMatchObject([{ kind: 'silent', requestId: 'silent' }]);
  expect(f.turns.get('a')!.read().revision).toBe(1);
  expect(f.sends).toEqual([]);
  f.queue.schedule(f.request('first'));
  f.queue.schedule(f.request('other', 'b'));
  await f.at(0);
  await f.at(3000);
  expect(f.sends.map(row => [row.id, row.at])).toEqual([['first', 3000]]);
  f.queue.schedule(f.request('again'));
  await f.at(3000);
  await f.at(4199);
  expect(f.sends).toHaveLength(1);
  await f.at(4200);
  expect(f.sends.map(row => [row.id, row.at])).toEqual([['first', 3000], ['other', 4200]]);
  await f.at(8_999);
  expect(f.sends).toHaveLength(2);
  await f.at(9_000);
  expect(f.sends.at(-1)).toMatchObject({ id: 'again', at: 9_000 });
});

it('pauses only the human typing pair and enforces its own private cooldown', async () => {
  const f = fixture();
  const direct = (id: string, playerId: string, peerAccountId: string) => f.request(id, playerId, {
    task: { kind: 'speech', trigger: 'reply', channel: 'direct', to: 2 }, route: { channel: 'direct', peerAccountId },
    requestTask: 'human-private-chat',
  });
  f.queue.schedule(direct('paused', 'a', 'human'));
  f.queue.schedule(direct('other-pair', 'b', 'human'));
  f.queue.schedule(f.request('public', 'c'));
  await f.at(0);
  f.queue.noteHumanTyping('human', 'a');
  await f.at(2000);
  await f.at(3000);
  expect(f.sends.map(row => row.id)).toEqual(['other-pair', 'public']);
  await f.at(4000);
  f.queue.schedule(direct('return', 'b', 'human'));
  f.queue.noteHumanMessage('human', 'b');
  await f.at(4000);
  await f.at(5000);
  expect(f.sends.at(-1)).toMatchObject({ id: 'paused', at: 5000 });
  await f.at(6000);
  expect(f.sends.at(-1)).toMatchObject({ id: 'return', at: 6000 });
});

it.each(['facts', 'phase', 'expiry', 'cancel', 'dispose'] as const)('discards an uncooperative draft after %s', async reason => {
  const f = fixture();
  let finish!: () => void;
  f.queue.schedule(f.request('old', 'a', { deadlineAt: 10_000, generate: (_, call) => new Promise(resolve => {
    finish = () => resolve(output(call));
  }) }));
  await f.at(0);
  if (reason === 'facts') f.changeFacts();
  if (reason === 'phase') f.changePhase();
  if (reason === 'cancel') f.queue.cancel('old');
  if (reason === 'dispose') f.queue.dispose();
  if (reason === 'expiry') await f.at(10_000);
  finish();
  await f.at(10);
  expect(f.sends).toEqual([]);
  expect(f.turns.get('a')!.read().revision).toBe(0);
  expect(f.completed).toMatchObject([{ requestId: 'old', kind: reason === 'expiry' ? 'expired' : 'cancelled' }]);
});

it('discards a prepared draft when a mandatory operation acquires the same coordinator', async () => {
  const f = fixture();
  const turns = f.turns.get('a')!;
  f.queue.schedule(f.request('speech'));
  await f.at(0);
  const outcome = await turns.run({
    task: { kind: 'vote', nominator: 1, nominee: 2, isDead: false, canRaise: true, deadVoteAvailable: false },
    requestId: 'ballot', requestTask: 'vote', priority: 'mandatory', refresh: async () => {}, valid: () => true,
    generate: async (_, call) => ({ ...output(call), answer: { kind: 'vote', raised: false, useDeadVote: false } }),
    write: async () => ({ gameId: 'g', playerId: 'a', operationId: 'ballot', accepted: true }), lookup: async () => 'unknown',
  });
  await f.at(3000);
  expect(outcome).toBe('accepted');
  expect(f.completed).toMatchObject([{ kind: 'cancelled', requestId: 'speech' }]);
  expect(f.sends).toEqual([]);
  expect(turns.read()).toMatchObject({ revision: 1, state: { strategy: { note: 'ballot' } } });
});

it('reports a failed model turn without submitting its draft', async () => {
  const f = fixture();
  f.queue.schedule(f.request('failed', 'a', { generate: async () => { throw Error('failed'); } }));
  await f.at(0);
  expect(f.completed).toMatchObject([{ kind: 'failed', requestId: 'failed' }]);
  expect(f.sends).toEqual([]);
  expect(f.turns.get('a')!.read().revision).toBe(0);
});

it('leaves an inconclusive write with its owner and adopts a later authoritative receipt once', async () => {
  const f = fixture();
  let evidence: TurnReceipt | 'unknown' = 'unknown';
  const write = vi.fn<SpeechRequest['write']>().mockResolvedValue('unknown');
  f.queue.schedule(f.request('recover', 'a', { write, lookup: async () => evidence }));
  await f.at(0);
  await f.at(3000);
  expect(f.completed).toEqual([]);
  expect(f.turns.get('a')!.read().revision).toBe(0);
  evidence = { gameId: 'g', playerId: 'a', operationId: 'recover', accepted: true, channel: 'public', entryId: 'e', seq: 1 };
  expect(await f.queue.reconcile('recover')).toBe('accepted');
  expect(f.queue.observe(evidence)).toBe(false);
  expect(write).toHaveBeenCalledTimes(1);
  expect(f.completed).toMatchObject([{ kind: 'speech-ready', requestId: 'recover' }]);
  expect(f.turns.get('a')!.read().revision).toBe(1);
});

it('reports the matching receipt when reconciliation and a mismatched write acknowledgement race', async () => {
  const f = fixture();
  let finishWrite!: (receipt: TurnReceipt) => void;
  const receipt: TurnReceipt = { gameId: 'g', playerId: 'a', operationId: 'race', accepted: true,
    channel: 'public', entryId: 'accepted', seq: 1 };
  f.queue.schedule(f.request('race', 'a', {
    write: () => new Promise(resolve => { finishWrite = resolve; }),
    lookup: async () => receipt,
  }));
  await f.at(0);
  await f.at(3000);
  const reconcile = f.queue.reconcile('race');
  finishWrite({ ...receipt, operationId: 'unrelated', entryId: 'wrong' });
  expect(await reconcile).toBe('accepted');
  expect(f.completed).toMatchObject([{ kind: 'speech-ready', requestId: 'race', receipt }]);
});

it('drains a committing write through its matching acknowledgement after disposal', async () => {
  const f = fixture();
  let finishWrite!: (receipt: TurnReceipt) => void;
  const receipt: TurnReceipt = { gameId: 'g', playerId: 'a', operationId: 'closing', accepted: true,
    channel: 'public', entryId: 'accepted', seq: 1 };
  f.queue.schedule(f.request('closing', 'a', { write: () => new Promise(resolve => { finishWrite = resolve; }) }));
  await f.at(0);
  await f.at(3000);
  const drain = f.queue.dispose();
  expect(f.queue.schedule(f.request('new'))).toBe(false);
  expect(f.completed).toEqual([]);
  finishWrite(receipt);
  await drain;
  expect(f.completed).toMatchObject([{ kind: 'speech-ready', requestId: 'closing', receipt }]);
  expect(f.turns.get('a')!.read().revision).toBe(1);
});

it('keeps an unknown write open during disposal until read-only reconciliation is definitive', async () => {
  const f = fixture();
  let evidence: 'rejected' | 'unknown' = 'unknown';
  const write = vi.fn<SpeechRequest['write']>().mockResolvedValue('unknown');
  f.queue.schedule(f.request('unknown', 'a', { write, lookup: async () => evidence }));
  await f.at(0);
  await f.at(3000);
  const drain = f.queue.dispose();
  let drained = false;
  void Promise.resolve(drain).then(() => { drained = true; });
  expect(await f.queue.reconcile('unknown')).toBe('unknown');
  expect(drained).toBe(false);
  expect(f.completed).toEqual([]);
  expect(f.turns.get('a')!.read().revision).toBe(0);
  evidence = 'rejected';
  expect(await f.queue.reconcile('unknown')).toBe('discarded');
  await drain;
  expect(drained).toBe(true);
  expect(f.completed).toMatchObject([{ kind: 'failed', requestId: 'unknown' }]);
  expect(write).toHaveBeenCalledTimes(1);
});

it('commits the first bubble immediately and keeps the whole public channel until every tail has arrived', async () => {
  const f = fixture();
  f.queue.schedule(f.request('burst', 'a', { deadlineAt: 1000,
    generate: async (_, call) => output(call, { say: ['第一句', '第二句', '第三句'] }) }));
  f.queue.schedule(f.request('other', 'b'));
  await f.at(0); await f.at(800);
  expect(f.turns.get('a')!.read().revision).toBe(1);
  expect(f.sends.map(s => s.say)).toEqual(['第一句']);
  expect(f.completed).toEqual([]);
  f.changeFacts();
  f.queue.noteHumanTyping();
  f.queue.noteHumanMessage();
  await f.at(1299);
  expect(f.sends).toHaveLength(1);
  await f.at(1300); await f.at(1800);
  expect(f.sends.map(s => s.say)).toEqual(['第一句', '第二句', '第三句']);
  expect(f.completed.filter(e => e.requestId === 'burst')).toMatchObject([{ kind: 'speech-ready' }]);
  expect(f.turns.get('a')!.read().revision).toBe(1);
  await f.queue.dispose();
});

it.each(['phase', 'dispose'])('ends a pending tail on %s and keeps the accepted revision', async reason => {
  const f = fixture();
  f.queue.schedule(f.request('burst', 'a', { generate: async (_, call) => output(call, { say: ['一', '二'] }) }));
  await f.at(0); await f.at(800);
  if (reason === 'phase') f.changePhase();
  else await f.queue.dispose();
  await f.at(1300);
  expect(f.sends.map(s => s.say)).toEqual(['一']);
  expect(f.turns.get('a')!.read().revision).toBe(1);
  expect(f.completed).toMatchObject([{ kind: 'speech-ready' }]);
  await f.queue.dispose();
});

it('reconciles an unknown tail by its own operation without re-appending or recommitting', async () => {
  const f = fixture();
  const ids: string[] = [];
  const evidence = (id: string): TurnReceipt => ({ gameId: 'g', playerId: 'a', operationId: id, accepted: true,
    channel: 'public', entryId: id, seq: 1 });
  let found = false;
  f.queue.schedule(f.request('burst', 'a', { generate: async (_, call) => output(call, { say: ['一', '二'] }),
    write: async (_, __, id) => { ids.push(id); return ids.length === 1 ? evidence(id) : 'unknown'; },
    lookup: async id => found && id === ids[1] ? evidence(id) : 'unknown' }));
  await f.at(0); await f.at(800); await f.at(1300);
  expect(ids).toHaveLength(2);
  expect(new Set(ids).size).toBe(2);
  expect(f.queue.pendingReceipts()).toEqual([ids[1]]);
  expect(f.queue.observe(evidence(ids[0]!))).toBe(false);
  const drain = f.queue.dispose();
  found = true;
  expect(await f.queue.reconcile(ids[1]!)).toBe('accepted');
  await drain;
  expect(ids).toHaveLength(2);
  expect(f.turns.get('a')!.read().revision).toBe(1);
  expect(f.completed).toMatchObject([{ kind: 'speech-ready' }]);
});

it('allows the next mandatory seat action to use the accepted patch while a tail is still pending', async () => {
  const f = fixture();
  const seat = f.turns.get('a')!;
  f.queue.schedule(f.request('burst', 'a', { generate: async (_, call) => output(call, { say: ['一', '二'] }) }));
  await f.at(0); await f.at(800);
  const answer = await seat.run({
    task: { kind: 'vote', nominator: 1, nominee: 2, isDead: false, canRaise: true, deadVoteAvailable: false },
    requestId: 'vote', requestTask: 'vote', priority: 'mandatory', refresh: async () => {}, valid: () => true,
    generate: async (snapshot, call) => {
      expect(snapshot.state.strategy.note).toBe('burst');
      return { ...call, update: { strategy: { note: 'ballot' } }, answer: { kind: 'vote', raised: false, useDeadVote: false } };
    },
    write: async () => ({ gameId: 'g', playerId: 'a', operationId: 'vote', accepted: true }), lookup: async () => 'unknown',
  });
  expect(answer).toBe('accepted');
  await f.at(1300);
  expect(f.sends.map(row => row.say)).toEqual(['一', '二']);
  expect(seat.read()).toMatchObject({ revision: 2, state: { strategy: { note: 'ballot' } } });
  await f.queue.dispose();
});

it.each(['recover', 'dispose'])('retries a throwing tail preflight before any write and can %s', async action => {
  const f = fixture();
  let readable = false;
  f.queue.schedule(f.request('burst', 'a', { generate: async (_, call) => output(call, { say: ['一', '二'] }),
    tailValid: () => { if (!readable) throw Error('temporary snapshot failure'); return true; } }));
  await f.at(0); await f.at(800); await f.at(1300);
  expect(f.queue.pendingReceipts()).toEqual([]);
  expect(f.sends.map(row => row.say)).toEqual(['一']);
  if (action === 'dispose') await f.queue.dispose();
  readable = true;
  await f.at(1800); await f.at(2300);
  expect(f.sends.map(row => row.say)).toEqual(action === 'recover' ? ['一', '二'] : ['一']);
  expect(f.completed).toMatchObject([{ kind: 'speech-ready' }]);
  expect(f.turns.get('a')!.read().revision).toBe(1);
  await f.queue.dispose();
});
