import { expect, it } from 'vitest';
import { journalCategory, type JournalAudience, type JournalEntry, type JournalEvent } from '@ticktale/core';
import { createLlmPlayer, type LlmPlayer, type PlayerContext, type PlayerQuestion } from '@ticktale/llm';
import type { ChatEvent } from '@ticktale/communication';
import type { AccountProfileDto, SnapshotDto } from '@ticktale/protocol';
import { createRoomAiPlayers } from '../src/ai-player/runtime/room-ai-players.js';

const bot: AccountProfileDto = { id: 'bot', username: 'bot', displayName: '青', email: 'bot@test.invalid', avatar: null,
  avatarFrameId: null, bubbleThemeId: null, createdAt: 1, recordsVisibility: 'private', role: 'user' };

function entry(seq: number, event: JournalEvent, audience: JournalAudience): JournalEntry {
  return { id: `event-${seq}`, seq, day: 0, phase: 'night', category: journalCategory(event), audience, event };
}

function chat(seq: number, sender: string, body: string, recipient?: string): ChatEvent {
  const participant = (accountId: string) => ({ accountId, displayName: accountId });
  return { roomId: '123456', gameId: 'game', channel: recipient ? 'direct' : 'public', recipients: [bot.id],
    entry: { at: 1, seq, sender: participant(sender), body, ...(recipient ? { recipient: participant(recipient) } : {}) } };
}

function votingRoom(player: LlmPlayer, extraEntries: JournalEntry[] = [], size = 5, rejectVote = false) {
  const entries = [
    entry(1, { type: 'information.received', recipientSeat: 1, displayRole: 'fortune-teller', channel: 'ability',
      actualMessage: { type: 'demonAmongTwo', yes: true, players: [{ seat: 2 }, { seat: 3 }] } }, { kind: 'seat', seat: 1 }),
    entry(2, { type: 'public.claim', seat: 3, claim: { type: 'statement', text: '我是镇长' } }, { kind: 'public' }),
    entry(3, { type: 'information.received', recipientSeat: 2, channel: 'ability',
      actualMessage: { type: 'demonBluffs', bluffs: ['other-seat-secret'] } }, { kind: 'seat', seat: 2 }),
    entry(4, { type: 'identity.changed', seat: 1, before: 'hidden-role', after: 'drunk' }, { kind: 'truth' }),
    ...extraEntries,
  ];
  const members = [bot.id, 'two', 'three', 'four', 'five', ...Array.from({ length: size - 5 }, (_, i) => `player-${i + 6}`)].map((accountId, index) =>
    ({ accountId, displayName: accountId, seat: index + 1, joinedAt: 1 }));
  const snapshot: SnapshotDto = {
    serverTime: 1, room: { id: '123456', title: 'test', status: 'playing', hostId: 'two', storyteller: { kind: 'ai' },
      seatCount: size, memberLimit: size + 1, spectatorVisibility: 'public', members, version: 1, createdAt: 1, updatedAt: 1 },
    setup: { deliveryDelay: { minSeconds: 0, maxSeconds: 0 }, seatCount: size,
      script: { id: 'test', name: '测试', minPlayers: 5, maxPlayers: 15, roles: ['fortune-teller', 'scarlet-woman', 'imp'] },
      readiness: { scriptSelected: true, seatCountInRange: true, allSeatsOccupied: true, allSeatsPreset: true, assignmentValid: true, canStart: false } },
    roles: [], game: { id: 'game', lifecycle: 'running', busy: false, phase: 'day', dayNumber: 1, dayStage: 'vote',
      players: members.map(({ seat }) => ({ seat, alive: seat !== 1, ...(seat === 1 ? { deadVoteAvailable: true } : {}) })),
      self: { seat: 1, role: 'fortune-teller', alignment: 'good' }, decisions: [], journalEpoch: 'game-1', journalHead: entries.length,
      actions: [{ id: 'own-choice', actorSeat: 1, night: 1, roleId: 'fortune-teller', state: 'received', targets: [2, 3],
        roleTargets: [], results: ['storyteller-reference-secret'] },
        { id: 'timeout', actorSeat: 1, night: 2, roleId: 'fortune-teller', state: 'completed', targets: [], roleTargets: [] }],
      verdict: null, executionResolved: false, pendingExecution: 2,
      nominations: [{ nominator: 3, nominee: 2, votes: 3, result: 'passed' }],
      voting: { id: 'vote', order: [5, 1, 2, 3, 4, ...members.slice(5).map(row => row.seat)], cursor: 1, nominator: 2, nominee: 4, deadline: 10000, threshold: 2,
        ballots: [{ seat: 5, raised: true, counted: true }, { seat: 1, raised: false }, { seat: 3, raised: true }] } },
  };
  let deliver!: (event: ChatEvent) => void;
  const controller = createRoomAiPlayers({ roomId: snapshot.room.id, players: [bot], now: () => 1,
    application: { snapshot: async () => snapshot, request: async (_actor, request) => {
      if (request.type === 'vote.set' && rejectVote) throw new Error('rejected');
      return { entries: request.type === 'session.journal' ? entries.slice(request.payload.afterOffset) : [], epoch: 'game-1', head: entries.length, hasMore: false };
    },
      subscribeChatEvents: listener => { deliver = listener; return () => {}; } },
    player,
  });
  function publish(row: JournalEntry) { entries.push(row); snapshot.game!.journalHead = entries.length; }
  function deliverWithOrder(event: ChatEvent, ordered = true, day = snapshot.game!.dayNumber) {
    const publicJournalHead = entries.filter(entry => entry.audience.kind === 'public').length;
    deliver(ordered ? { ...event, position: { publicJournalHead, day, phase: 'day' } } : event);
  }
  return { controller, snapshot, deliver: deliverWithOrder, publish };
}

async function votingContext(deliveries: ChatEvent[] = [], secondVote?: 'accepted' | 'rejected'): Promise<PlayerContext> {
  let context: PlayerContext | undefined;
  const { controller, snapshot, deliver } = votingRoom({
    speak: async (input, opportunity) => ({ gameId: input.gameId, playerId: bot.id, requestId: opportunity.id, intent: { kind: 'silent' } }),
    decide: async (input, question) => { context = input; return { gameId: input.gameId, playerId: bot.id, requestId: question.id,
      intent: { kind: 'vote', raised: false, useDeadVote: false } }; },
  }, [], 5, secondVote === 'rejected');
  try {
    deliveries.forEach(event => deliver(event));
    await controller.tick();
    if (secondVote) {
      await controller.tick();
      snapshot.game!.voting = { ...snapshot.game!.voting!, id: 'second-vote', nominee: 3 };
      await controller.tick();
    }
  } finally { controller.dispose(); }
  expect(context).toBeDefined();
  return context!;
}

function captureVotes() {
  const votes: { context: PlayerContext; task: PlayerQuestion }[] = [];
  const player = createLlmPlayer({ now: () => 1, loadCredentials: async () => [{ baseUrl: 'https://model.invalid', apiKey: 'test', model: 'test' }],
    fetch: async (_url, init) => {
      const payload = JSON.parse(JSON.parse(init.body).messages[1].content);
      const voting = payload.task.kind === 'vote';
      if (voting) votes.push(payload);
      const answer = voting ? { kind: 'vote', raised: false, useDeadVote: false } : { kind: 'silent' };
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ answer }) } }] }) };
    } });
  return { votes, player };
}

const dayEntry = (seq: number, event: JournalEvent): JournalEntry =>
  ({ ...entry(seq, event, { kind: 'public' }), phase: 'day', day: 1 });

it.each(['public', 'absent', 'third-party private', 'later public', 'later public before polling', 'later public after dawn', 'missing delivery order'])('attributes a formal relay using the seat’s %s original in the outgoing vote', async channel => {
  const { votes, player } = captureVotes();
  const formal = (seq: number, text: string) => dayEntry(seq, { type: 'public.claim', seat: 1, claim: { type: 'statement', text } });
  const { controller, deliver, publish, snapshot } = votingRoom(player, [formal(5, '我是占卜师。')]);
  try {
    await controller.tick();
    if (channel === 'public' || channel === 'third-party private') deliver(chat(1, 'five', '4号是坏人。', channel === 'public' ? undefined : 'two'));
    if (channel === 'missing delivery order') deliver(chat(1, 'five', '4号是坏人。'), false);
    const day = channel === 'later public after dawn' ? 2 : 1;
    publish({ ...formal(6, '转述5号：“4号是坏人。”'), day });
    if (channel === 'later public before polling') deliver(chat(1, 'five', '4号是坏人。'));
    if (channel === 'later public after dawn') {
      deliver(chat(1, 'five', '4号是坏人。'), true, day);
      snapshot.game!.dayNumber = day;
    }
    await controller.tick();
    if (channel === 'later public') deliver(chat(1, 'five', '4号是坏人。'));
    snapshot.game!.voting = { ...snapshot.game!.voting!, id: 'next-vote' };
    await controller.tick();
    const input = votes.at(-1)!.context;
    const original = 'chat:["game","public",1]';
    const expected = { id: 'event-6', speakerId: 'bot', interpretation: 'unverified-player-claim', sourceIds: channel === 'public' ? [original] : [] };
    expect(input.viewpoint!.evidence.find(row => row.id === 'event-6')).toMatchObject(expected);
    expect(input.publicFacts!.find(row => row.id === 'event-6')).toMatchObject(expected);
    if (channel === 'later public after dawn') expect(input.chat!.find(row => row.senderId === 'five')?.day).toBe(2);
    expect(JSON.stringify(input)).not.toMatch(/statementBody|observedChatCount|publicJournalHead/);
    expect(input.viewpoint!.position).toContain('我是占卜师');
    expect(input.viewpoint!.position).not.toContain('转述');
    if (channel === 'public') expect(input.viewpoint!.evidence.find(row => row.id === original)).toMatchObject({ speakerId: 'five', sourceIds: [original] });
    else if (channel === 'absent' || channel === 'third-party private') expect(input.chat).toHaveLength(0);
  } finally { controller.dispose(); }
});

it.each(['initial', 'review'])('delivers the %s witness despite 50 prior nominations in a 15-seat game', async attempt => {
  const { votes, player } = captureVotes();
  const history = Array.from({ length: 50 }, (_, index) => {
    const seq = 5 + index * 3, nominator = 1 + index % 15, nominee = 1 + (index + 1) % 15;
    const casts = Array.from({ length: 15 }, (_, i) => ({ voter: i + 1, inFavor: i < 8, deadVoteConsumed: false }));
    return [dayEntry(seq, { type: 'nomination.made', nominator, nominee }), dayEntry(seq + 1, { type: 'vote.cast', nominee, casts }),
      dayEntry(seq + 2, { type: 'vote.settled', nominator, nominee, votes: 8, threshold: 8, result: 'passed', tied: false, invalidated: false })];
  }).flat();
  const { controller, deliver } = votingRoom(player, history, 15);
  try {
    const witness = '提名前他已私下向我报过圣徒。';
    deliver(chat(1, 'four', '我先退水，我是圣徒。'));
    if (attempt === 'review') { await controller.tick(); await controller.tick(); }
    deliver(chat(2, 'two', witness));
    await controller.tick(); await controller.tick();
    if (attempt === 'review') {
      deliver(chat(3, 'five', '我可以作证，4号向我报过圣徒。'));
      await controller.tick();
    }
    expect(votes).toHaveLength(attempt === 'initial' ? 1 : 2);
    const { context, task } = votes.at(-1)!;
    expect(context.players).toHaveLength(15);
    const id = 'chat:["game","public",2]';
    expect(context.viewpoint!.evidence.find(row => row.id === id)).toMatchObject({
      text: expect.stringContaining(witness), speakerId: 'two', sourceIds: [id], interpretation: 'unverified-player-claim',
    });
    expect(context.viewpoint!.evidence.find(row => row.speakerId === 'four')?.text).toContain('我先退水，我是圣徒。');
    expect(JSON.stringify(context).length + JSON.stringify(task).length).toBeLessThanOrEqual(16_000);
  } finally { controller.dispose(); }
});

it('gives the perceived role and other script possibilities their public ability text', async () => {
  const context = await votingContext();
  expect(context.self).toEqual({ role: 'fortune-teller', alignment: 'good' });
  expect(context.scriptRoles?.map(row => row.id)).toEqual(['fortune-teller', 'scarlet-woman', 'imp']);
  expect(context.scriptRoles).toContainEqual({ id: 'fortune-teller', name: '占卜师', mechanics: 'two-player-demon', ability: expect.stringMatching(/善良玩家.*视为恶魔/) });
  expect(context.scriptRoles).toContainEqual({ id: 'scarlet-woman', name: '红唇女郎', ability: expect.stringContaining('五名') });
});

it('distinguishes the actual private reading and its night from another player’s public claim', async () => {
  const context = await votingContext();
  expect(context.information?.find(row => row.id === 'event-1')?.text).toMatch(/第\s*1\s*夜.*占卜师.*2号.*3号.*有恶魔/);
  expect(context.publicFacts?.find(row => row.id === 'event-2')?.text).toMatch(/3号.*声明.*我是镇长/);
  expect(JSON.stringify(context)).not.toMatch(/other-seat-secret|hidden-role|"drunk"|storyteller-reference-secret/);
  expect(context.actions?.find(row => row.id === 'action:own-choice')).toMatchObject({ day: 0, phase: 'night', text: expect.stringMatching(/第1夜.*2号.*3号/) });
  expect(context.information?.some(row => /亡者票.*可用/.test(row.text))).toBe(true);
});

it('shows the vote threshold, standing execution, votes needed to replace it and the hands already counted', async () => {
  const current = (await votingContext()).publicFacts?.find(row => row.id === 'current-day')?.text;
  expect(current).toMatch(/门槛\s*2\s*票/);
  expect(current).toMatch(/待处决.*2号/);
  expect(current).toMatch(/4\s*票.*(?:取代|待处决)/);
  expect(current).toMatch(/已计入.*5号/);
  expect(current).toMatch(/尚未计入.*3号/);
});

it('does not turn a completed window with no recorded choice into an action taken by the player', async () => {
  const context = await votingContext();
  expect(context.actions?.some(row => row.id === 'action:timeout')).toBe(false);
});

it('links repeated attributed quotations to the original while keeping independent firsthand reports distinct', async () => {
  const context = await votingContext([
    chat(1, 'two', '我查到4号是坏人。'), chat(2, 'three', '转述2号：“我查到4号是坏人。”'),
    chat(3, 'three', '2号原话：“我查到4号是坏人。”'), chat(4, 'five', '我查到4号是坏人。'),
    chat(5, 'three', '转述2号：“我查到5号是坏人。”'),
  ]);
  const claims = context.viewpoint?.evidence.filter(row => row.id.startsWith('chat:'));
  expect(claims).toHaveLength(5);
  const [original, first, second, independent, unresolved] = claims!;
  expect(first!.sourceIds).toEqual([original!.id]);
  expect(second!.sourceIds).toEqual([original!.id]);
  expect(independent!.sourceIds).toEqual([independent!.id]);
  expect(unresolved!.sourceIds).toEqual([]);
});

it('keeps public and delivered private seat evidence distinct at the same seq and omits a third party channel', async () => {
  const context = await votingContext([chat(1, 'two', '我是镇长'), chat(1, 'two', '我是圣徒', 'bot'),
    chat(1, 'two', '他人秘密', 'four'), chat(2, 'bot', '我是猎手'), chat(3, 'bot', '我承诺投4号')]);
  const evidence = context.viewpoint?.evidence;
  expect(evidence?.find(row => row.text.includes('我是圣徒'))?.id).toBeTruthy();
  expect(evidence?.find(row => row.text.includes('我是圣徒'))?.id)
    .not.toBe(evidence?.find(row => row.speakerId === 'two' && row.text.includes('我是镇长'))?.id);
  expect(JSON.stringify(context)).not.toContain('他人秘密');
  expect(context.viewpoint?.position).toContain('我承诺投4号');
  expect(context.viewpoint?.position).toContain('我是猎手');
});

it('remembers the prior ballot only after the engine accepts it', async () => {
  expect((await votingContext([], 'accepted')).viewpoint?.position).toMatch(/4号.*放手/);
  expect((await votingContext([], 'rejected')).viewpoint?.position).toBeUndefined();
});

it('matches an explicit paraphrase with the same target and result, without treating a vocative or ambiguous quote as corroboration', async () => {
  const context = await votingContext([chat(1, 'two', '我是调查员，昨晚我主动验了4，他是坏人'),
    chat(2, 'three', '转述2号：他说主动验了4号是坏人。'), chat(3, 'three', '2号：你是坏人吗？'),
    chat(4, 'two', '我查到5号是坏人。'), chat(5, 'two', '我查到5号是坏人。'),
    chat(6, 'three', '引用2号：“我查到5号是坏人。”'), chat(7, 'three', '2号说4号可疑，我没亲自查过。')]);
  const rows = context.viewpoint!.evidence.filter(row => row.id.startsWith('chat:'));
  expect(rows[1]!.sourceIds).toEqual([rows[0]!.id]);
  expect(rows[2]!.sourceIds).toEqual([rows[2]!.id]);
  expect(rows[5]!.sourceIds).toEqual([]);
  expect(rows[6]!.sourceIds).toEqual([]);
});
