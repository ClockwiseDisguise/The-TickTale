import { expect, it, vi } from 'vitest';
import type { AuthorizedSeatEvent, AuthorizedSeatHistory, SeatBinding } from '@ticktale/communication';
import type { JournalPageDto } from '@ticktale/protocol';
import { createSeatFactsStore } from '../../src/application/ai-player/runtime/room-ai-context.js';

type JournalEvent = JournalPageDto['entries'][number]['event'];

function seatHistory(events: readonly AuthorizedSeatEvent[] = []): AuthorizedSeatHistory {
  return {
    game: {
      phase: 'day', dayNumber: 1, dayStage: 'vote',
      players: [{ seat: 1, alive: false, deadVoteAvailable: true }, { seat: 2, alive: true }, { seat: 3, alive: true }],
      self: { seat: 1, role: 'fortune-teller', alignment: 'good', remaining: 0 },
      voting: { nominator: 2, nominee: 3, threshold: 2, ballots: [{ seat: 2, raised: true, counted: false }] },
      pendingNomination: { nominator: 2, nominee: 3 },
    },
    names: [{ seat: 1, name: '自己' }, { seat: 2, name: '别人' }, { seat: 3, name: '第三席' }],
    head: events.length, events,
  };
}

function journal(publishOrder: number, seq: number, event: JournalEvent,
  audience: JournalPageDto['entries'][number]['audience'] = { kind: 'public' }): Extract<AuthorizedSeatEvent, { kind: 'journal' }> {
  const category = event.type === 'life.announced' ? 'state' : audience.kind === 'public' ? 'publicAction' : 'ability';
  return { kind: 'journal', publishOrder, entry: { id: `j${seq}`, seq, day: 1, phase: 'day', category, audience, event } };
}

const spectator = { kind: 'spectator', id: 'spec', name: '已离开的观众' } as const;
const storyteller = { kind: 'storyteller', id: 'host', name: '主持' } as const;

it('preserves structured recognition and own choice targets only from authorized formal events', async () => {
  const audience = { kind: 'seat', seat: 1 } as const;
  const recognition = journal(1, 1, { type: 'information.received', recipientSeat: 1, channel: 'setup',
    actualMessage: { type: 'evilRecognition', demon: { seat: 1 }, minions: [{ seat: 2 }] } }, audience);
  const selected = journal(2, 2, { type: 'choice.made', chooserSeat: 1, displayRole: 'imp', choiceKind: 'player', selection: { seats: [3] } }, audience);
  const wrong = journal(3, 3, { type: 'information.received', recipientSeat: 2, channel: 'setup',
    actualMessage: { type: 'evilRecognition', demon: { seat: 3 }, minions: [] } }, { kind: 'seat', seat: 2 });
  const fixture = historyBinding(seatHistory([recognition, selected, wrong]));
  const store = createSeatFactsStore(fixture.binding);
  try {
    await store.initialize();
    expect(store.read().information).toHaveLength(1);
    expect(store.read().information[0]).toMatchObject({ recognition: { demon: 1, minions: [2] } });
    expect(store.read().actions[0]).toMatchObject({ targetSeats: [3], abilityRole: 'imp' });
  } finally { store.dispose(); }
});

function chat(publishOrder: number, seq: number, body: string, to?: AuthorizedSeatEventChat['to'],
  from: AuthorizedSeatEventChat['from'] = spectator): AuthorizedSeatEventChat {
  return { kind: 'chat', id: `chat:${JSON.stringify(['game', to === undefined ? 'public' : ['recipient', 'sender'], seq])}`,
    publishOrder, day: 1, phase: 'day', from, ...(to === undefined ? {} : { to }),
    entry: { seq, at: 70, body, sender: { accountId: 'sender', displayName: '原来的名字' },
      ...(to === undefined ? {} : { recipient: { accountId: 'recipient', displayName: '收件人' } }) } };
}

it('preserves delivered candidate arrays and role-in-play receipts without inferring true roles or exposing sources', async () => {
  const audience = { kind: 'seat', seat: 1 } as const;
  const recognition = journal(1, 1, { type: 'information.received', recipientSeat: 1, channel: 'setup',
    actualMessage: { type: 'teamRecognition', audience: 'minions', demons: [{ seat: 3 }, { seat: 2 }], minions: [{ seat: 1 }] } }, audience);
  const inPlayBase = journal(2, 2, { type: 'information.received', recipientSeat: 1, channel: 'ability',
    actualMessage: { type: 'roleInPlay', role: 'widow' } }, audience);
  const inPlay = { ...inPlayBase, entry: { ...inPlayBase.entry, actorSeat: 3, actionId: 'hidden-source-action' } };
  const wrong = journal(3, 3, { type: 'information.received', recipientSeat: 2, channel: 'setup',
    actualMessage: { type: 'teamRecognition', audience: 'demon', demons: [{ seat: 2 }], minions: [{ seat: 3 }] } }, { kind: 'seat', seat: 2 });
  const store = createSeatFactsStore(historyBinding(seatHistory([recognition, inPlay, wrong])).binding);
  try {
    await store.initialize();
    const facts = store.read();
    expect(facts.information).toHaveLength(2);
    expect(facts.information[0]).toMatchObject({ recognition: { audience: 'minions', demons: [3, 2], minions: [1] } });
    expect(facts.information[0]?.recognition).not.toHaveProperty('demon');
    expect(facts.information[1]).toMatchObject({ roleInPlay: 'widow' });
    expect(facts.information[1]).not.toHaveProperty('source');
    expect(facts.information[1]).not.toHaveProperty('abilitySource');
    expect(facts.information[1]).not.toHaveProperty('actorSeat');
    expect(JSON.stringify(facts)).not.toContain('hidden-source-action');
  } finally { store.dispose(); }
});

it('keeps a formula out of the AI player’s in-play facts', async () => {
  const formula = journal(1, 1, { type: 'information.received', recipientSeat: 1, channel: 'ability',
    displayRole: 'alchemist', actualMessage: { type: 'roleInPlay', role: 'mastermind' } }, { kind: 'seat', seat: 1 });
  const store = createSeatFactsStore(historyBinding(seatHistory([formula])).binding);
  try {
    await store.initialize();
    const info = store.read().information[0];
    expect(info?.text).toContain('配方是主谋');
    expect(info?.text).not.toContain('主谋在场');
    expect(info).not.toHaveProperty('roleInPlay');
  } finally { store.dispose(); }
});

type AuthorizedSeatEventChat = Extract<AuthorizedSeatEvent, { kind: 'chat' }>;

it('keeps evil-group messages labeled as private without advancing the public speech cursor', async () => {
  const publicLine = chat(1, 1, '公开发言');
  const groupLine: AuthorizedSeatEventChat = { ...chat(2, 1, '群内计划'), id: 'evil-1', channel: 'evil',
    entry: { ...chat(2, 1, '群内计划').entry, group: 'evil' } };
  const fixture = historyBinding(seatHistory([publicLine, groupLine]));
  const store = createSeatFactsStore(fixture.binding);
  try {
    await store.initialize();
    expect(store.read().privateChat.at(-1)).toMatchObject({ channel: 'evil', text: '群内计划' });
    expect(store.publicCursor()).toBe(publicLine.id);
  } finally { store.dispose(); }
});

function historyBinding(initial: AuthorizedSeatHistory) {
  let history = initial;
  let listener: Parameters<SeatBinding['subscribe']>[0] | undefined;
  const unsubscribe = vi.fn(() => { listener = undefined; });
  const binding: SeatBinding = {
    seat: 1,
    read: vi.fn(async (knownHead?: number) => knownHead === history.head ? { ...history, events: [] } : history),
    subscribe: vi.fn(next => { listener = next; return unsubscribe; }),
  };
  return { binding, unsubscribe, send: (event?: AuthorizedSeatEvent) => listener?.(event), set: (value: AuthorizedSeatHistory) => { history = value; } };
}

it('merges concurrent history and live deliveries by publication order and stable ID only', async () => {
  const raw = '转述：“我是圣徒。”！？';
  const direct = chat(4, 1, raw, 1);
  const announcement = journal(5, 1, { type: 'life.announced', seat: 2, alive: false });
  const publicChat = chat(6, 1, raw, undefined, storyteller);
  const later = chat(7, 2, raw, undefined, 2);
  const fixture = historyBinding(seatHistory([later, direct, announcement, publicChat]));
  let resolveFirst!: (value: AuthorizedSeatHistory) => void;
  vi.mocked(fixture.binding.read).mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; }));
  const store = createSeatFactsStore(fixture.binding);
  const initializing = store.initialize();
  expect(fixture.binding.subscribe).toHaveBeenCalledOnce();
  fixture.send(later);
  fixture.send(publicChat);
  fixture.send();
  resolveFirst(seatHistory([direct, announcement, publicChat]));
  await initializing;

  const initial = store.read();
  expect(initial.privateChat).toEqual([expect.objectContaining({ channel: 'direct', from: spectator, to: 1, text: raw })]);
  expect(initial.publicChat.map(row => [row.from, row.text])).toEqual([
    [storyteller, raw], [2, raw],
  ]);
  expect(initial.board.find(row => row.seat === 2)).toMatchObject({ seat: 2 });
  expect(initial.publicChat.every(row => !('publishOrder' in row))).toBe(true);
  fixture.send({ ...direct, entry: { ...direct.entry, body: '同一ID的重放' } });
  expect(store.read()).toEqual(initial);

  store.dispose();
  expect(fixture.unsubscribe).toHaveBeenCalledOnce();
  fixture.send(chat(8, 3, '关闭之后'));
  const rebuilt = createSeatFactsStore(fixture.binding);
  await rebuilt.initialize();
  expect(rebuilt.read().publicChat).toEqual(initial.publicChat);
  expect(rebuilt.read().privateChat).toEqual(initial.privateChat);
  rebuilt.dispose();
});

it('preserves every formal delivery, including no-target choice, accepted vote, and an authorized opened grimoire', async () => {
  const audience = { kind: 'seat', seat: 1 } as const;
  const choice = journal(2, 1, { type: 'choice.made', chooserSeat: 1, displayRole: 'fortune-teller', choiceKind: 'player', selection: { seats: [] } }, audience);
  const reading = journal(3, 2, { type: 'information.received', recipientSeat: 1, channel: 'ability', displayRole: 'fortune-teller',
    actualMessage: { type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 3 }], yes: true } }, audience);
  const opened = journal(4, 3, { type: 'grimoire.display', recipientSeat: 1, state: 'opened' }, audience);
  const players = [{ seat: 2, role: 'imp', perceivedRole: null, alignment: 'evil', alive: true, drunk: false, poisoned: false, deadVoteAvailable: true }] as const;
  const vote = { kind: 'vote', id: 'vote:1', publishOrder: 6, day: 1, nominator: 2, nominee: 3, raised: true, useDeadVote: true } as const;
  const ownVote = journal(7, 4, { type: 'vote.cast', nominee: 3, casts: [{ voter: 1, inFavor: true, deadVoteConsumed: true }] });
  const wrongSeat = journal(8, 5, { type: 'information.received', recipientSeat: 2, channel: 'setup',
    actualMessage: { type: 'identity', role: 'imp', alignment: 'evil' } }, { kind: 'seat', seat: 2 });
  const fixture = historyBinding(seatHistory([ownVote, vote, { ...opened, grimoire: players }, wrongSeat, reading, choice]));
  const store = createSeatFactsStore(fixture.binding);
  await store.initialize();
  const { information, actions } = store.read();
  expect(information.map(row => row.id)).toEqual(['j2', 'j3']);
  expect(information[0]?.text).toContain('2号与3号中有恶魔。');
  expect(JSON.parse(information[1]!.text)).toEqual({ type: 'grimoire.displayed', players });
  expect(actions.map(row => row.id)).toEqual(['j1', 'j3', 'vote:1', 'j4']);
  expect(actions[0]?.text).toContain('无玩家');
  expect(actions[2]?.text).toContain('死亡票');
  store.dispose();
});

it('polls an authorized head without rebuilding 20,000 rows, and recovers a missed notice', async () => {
  const history = Array.from({ length: 20_000 }, (_, i) => chat(i + 1, i + 1, '原话' + i));
  const fixture = historyBinding(seatHistory(history));
  const store = createSeatFactsStore(fixture.binding);
  await store.initialize();
  for (let i = 0; i < 4; i++) await store.poll();
  expect(vi.mocked(fixture.binding.read).mock.calls.slice(1)).toEqual(Array(4).fill([20_000]));
  const missed = journal(20_001, 1, { type: 'life.announced', seat: 1, alive: false });
  fixture.set(seatHistory([...history, missed]));
  await store.poll();
  expect(store.diedToday()).toBe(true);
  expect(store.publicCursor()).toBe(missed.entry.id);
  expect(store.read().publicChat.map(row => row.id)).toEqual(history.map(row => row.id));
  await store.refresh();
  expect(fixture.binding.read).toHaveBeenLastCalledWith(undefined);
  store.dispose();
});

it('forces an authoritative read when a final refresh arrives during a conditional poll', async () => {
  const fixture = historyBinding(seatHistory());
  const store = createSeatFactsStore(fixture.binding);
  await store.initialize();
  const originalRevision = store.revision();
  let release!: (history: AuthorizedSeatHistory) => void;
  vi.mocked(fixture.binding.read).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const polling = store.poll();
  const finalRefresh = store.refresh();
  const missed = chat(1, 1, '提交前到达');
  fixture.set(seatHistory([missed]));
  release(seatHistory());
  await Promise.all([polling, finalRefresh]);
  expect(fixture.binding.read).toHaveBeenLastCalledWith(undefined);
  expect(store.revision()).not.toBe(originalRevision);
  expect(store.read().publicChat.map(row => row.text)).toEqual(['提交前到达']);
  store.dispose();
});

it('coalesces initialization, retries a failed read, and drains an invalidation during recovery', async () => {
  const later = journal(12, 2, { type: 'public.claim', seat: 2, claim: { type: 'statement', text: '后来。' } });
  const fixture = historyBinding(seatHistory([later]));
  vi.mocked(fixture.binding.read).mockRejectedValueOnce(new Error('temporary'));
  const store = createSeatFactsStore(fixture.binding);
  const first = store.initialize();
  expect(store.initialize()).toBe(first);
  await expect(first).rejects.toThrow('temporary');
  let resolveRetry!: (value: AuthorizedSeatHistory) => void;
  vi.mocked(fixture.binding.read).mockImplementationOnce(() => new Promise(resolve => { resolveRetry = resolve; }));
  const retry = store.initialize();
  fixture.send();
  resolveRetry(seatHistory());
  await retry;
  expect(store.read().publicLedger.days[0]?.publicEvents?.[0]).toContain('后来。');
  expect(fixture.binding.subscribe).toHaveBeenCalledOnce();
  store.dispose();
});

it('derives own death today only from authorized public life announcements', async () => {
  const died = { type: 'life.announced', seat: 1, alive: false } as const;
  const fixture = historyBinding(seatHistory([journal(1, 1, died, { kind: 'truth' }),
    journal(2, 2, died, { kind: 'seat', seat: 2 }), journal(3, 3, { ...died, seat: 2 })]));
  const store = createSeatFactsStore(fixture.binding);
  await store.initialize();
  expect(store.diedToday()).toBe(false);
  fixture.send(journal(4, 4, died));
  expect(store.diedToday()).toBe(true);
  expect(store.read()).not.toHaveProperty('diedToday');
});

it('queries a death by the requested day while defaulting to the cached day', async () => {
  const history = seatHistory([journal(1, 1, { type: 'life.announced', seat: 1, alive: false })]);
  const fixture = historyBinding(history);
  const store = createSeatFactsStore(fixture.binding);
  try {
    expect(store.diedToday()).toBe(false);
    await store.initialize();
    expect(store.diedToday()).toBe(true);
    expect(store.diedToday(2)).toBe(false);

    fixture.set({ ...history, game: { ...history.game!, dayNumber: 2 } });
    await store.poll();
    expect(store.diedToday()).toBe(false);
    expect(store.diedToday(1)).toBe(true);
  } finally { store.dispose(); }
});
