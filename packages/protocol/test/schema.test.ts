import { describe, expect, it } from 'vitest';
import * as protocol from '../src/index.js';

const VERSION = protocol.PROTOCOL_VERSION;

const profile = {
  id: 'account-1', username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝',
  avatar: null, createdAt: 1000,
};
const room = {
  id: '123456', title: '今晚的钟楼', status: 'lobby', hostId: 'account-1', storytellerId: 'account-1',
  seatCount: 2, memberLimit: 4, spectatorVisibility: 'public', version: 0, createdAt: 1000, updatedAt: 1000,
  members: [
    { accountId: 'account-1', displayName: '爱丽丝', seat: null, joinedAt: 1000 },
    { accountId: 'account-2', displayName: '鲍勃', seat: 1, joinedAt: 1000 },
  ],
};
const playingRoom = { ...room, status: 'playing' };

const nomination = { nominator: 1, nominee: 2, votes: 2, result: 'passed' };
const logEntry = {
  seq: 1, day: 1, phase: 'day', type: 'nomination',
  source: { actor: 'engine' }, visibility: { scope: 'public' }, data: { nominator: 1, nominee: 2 },
};
const gameFields = {
  roomId: '123456', gameId: 'game-1', phase: 'day', dayNumber: 1, status: 'running', verdict: null,
  dayState: { nominations: [nomination], pendingExecution: 2, dayEnded: false },
  log: [logEntry],
};
const publicGame = {
  ...gameFields,
  kind: 'public',
  players: [{ seat: 1, alive: true }, { seat: 2, alive: true }],
};
const playerGame = {
  ...gameFields,
  kind: 'player',
  players: [{ seat: 1, alive: true }, { seat: 2, alive: true }],
  self: { seat: 1, identity: { role: 'washerwoman', alignment: 'good' } },
};
const storytellerGame = {
  ...gameFields,
  kind: 'storyteller',
  players: [
    { seat: 1, alive: true, role: 'washerwoman', alignment: 'good', votes: 1, status: { drunk: false, poisoned: false } },
    { seat: 2, alive: true, role: 'imp', alignment: 'evil', votes: 'unlimited', status: { drunk: false, poisoned: false } },
  ],
};
const endedGame = { ...publicGame, status: 'ended', verdict: { winner: 'good', reason: 'all-demons-dead' } };
const pendingDecision = {
  id: 'game-1:day1:n1:vote:3', kind: 'vote', ownerSeat: 3,
  question: { type: 'vote', nominee: { seat: 2, alive: true }, prompt: '是否投票处决座位 2？' },
};

function roundTrip(schema: { parse(value: unknown): unknown }, value: unknown): unknown {
  const once = schema.parse(value);
  expect(schema.parse(once)).toEqual(once);
  return once;
}

function gameRequest(command: unknown) {
  return { kind: 'request', version: VERSION, requestId: 'req-1', type: 'game.command', payload: { roomId: '123456', command } };
}

describe('account contracts', () => {
  it('accepts bounded raw input while leaving business normalization to accounts', () => {
    const captcha = { captchaId: 'captcha-1', captcha: 'aB23c' };
    const input = {
      username: ' Alice ', email: ' Alice@Gmail.com ', displayName: ' 爱丽丝 ', password: '  a long passphrase  ', ...captcha,
    };
    expect(protocol.registerRequestSchema.parse(input)).toEqual(input);
    expect(protocol.loginRequestSchema.parse({ username: 'alice', password: 'legacy', ...captcha }))
      .toEqual({ username: 'alice', password: 'legacy', ...captcha });
    expect(protocol.updateDisplayNameRequestSchema.parse({ displayName: '新昵称' })).toEqual({ displayName: '新昵称' });
    const avatar = 'data:image/webp;base64,UklGRiQAAABXRUJQ';
    expect(protocol.updateAvatarRequestSchema.parse({ avatar })).toEqual({ avatar });
    expect(protocol.accountProfileSchema.parse({ ...profile, avatar })).toEqual({ ...profile, avatar });
    const challenge = { id: 'captcha-1', image: 'data:image/svg+xml;base64,PHN2Zy8+', expiresAt: 6000 };
    expect(protocol.captchaChallengeSchema.parse(challenge)).toEqual(challenge);
  });

  it('rejects forged identity fields and unbounded credentials', () => {
    const captcha = { captchaId: 'captcha-1', captcha: 'aB23c' };
    expect(protocol.registerRequestSchema.safeParse({
      username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝', password: 'password', ...captcha, id: 'admin',
    }).success).toBe(false);
    expect(protocol.registerRequestSchema.safeParse({ username: 'alice', displayName: '爱丽丝', password: 'password', ...captcha }).success).toBe(false);
    expect(protocol.registerRequestSchema.safeParse({
      username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝', password: 'password',
    }).success).toBe(false);
    expect(protocol.loginRequestSchema.safeParse({ username: 'alice', password: 'a'.repeat(257), ...captcha }).success).toBe(false);
    expect(protocol.loginRequestSchema.safeParse({ username: 'alice', password: 'legacy' }).success).toBe(false);
    expect(protocol.loginRequestSchema.safeParse({
      username: 'alice', password: 'legacy', captchaId: 'captcha-1', captcha: 'a'.repeat(17),
    }).success).toBe(false);
    expect(protocol.captchaChallengeSchema.safeParse({
      id: 'captcha-1', image: 'data:image/png;base64,AAAA', expiresAt: 6000,
    }).success).toBe(false);
    expect(protocol.updateDisplayNameRequestSchema.safeParse({ id: 'victim', displayName: '改名' }).success).toBe(false);
    expect(protocol.updateAvatarRequestSchema.safeParse({ avatar: 'data:image/svg+xml;base64,AAAA' }).success).toBe(false);
    expect(protocol.updateAvatarRequestSchema.safeParse({ avatar: 'data:image/png;base64,AAAA', id: 'victim' }).success).toBe(false);
    expect(protocol.updateAvatarRequestSchema.safeParse({
      avatar: `data:image/png;base64,${'A'.repeat(protocol.AVATAR_DATA_URL_MAX_LENGTH)}`,
    }).success).toBe(false);
  });

  it('only accepts public profile fields and excludes bearer tokens from JSON login responses', () => {
    expect(protocol.accountProfileSchema.parse(profile)).toEqual(profile);
    const login = { profile, expiresAt: 6000 };
    expect(protocol.loginResponseSchema.parse(login)).toEqual(login);
    for (const extra of [{ passwordHash: 'secret' }, { password: 'secret' }, { status: 'disabled' }]) {
      expect(protocol.accountProfileSchema.safeParse({ ...profile, ...extra }).success).toBe(false);
    }
    expect(protocol.accountProfileSchema.safeParse({ ...profile, avatar: 'data:image/svg+xml;base64,AAAA' }).success).toBe(false);
    expect(protocol.loginResponseSchema.safeParse({ ...login, token: 'secret' }).success).toBe(false);
  });
});

describe('lobby contracts', () => {
  it('accepts public room snapshots without hidden state, including game statuses', () => {
    expect(protocol.roomViewSchema.parse(room)).toEqual(room);
    expect(protocol.roomViewSchema.parse(playingRoom)).toEqual(playingRoom);
    expect(protocol.roomViewSchema.parse({ ...room, status: 'finished' })).toMatchObject({ status: 'finished' });
    expect(protocol.roomViewSchema.parse({ ...room, status: 'closed', members: [] })).toMatchObject({ status: 'closed' });
    expect(protocol.roomViewSchema.safeParse({ ...room, status: 'paused' }).success).toBe(false);
    expect(protocol.roomViewSchema.safeParse({ ...room, id: 'room-1' }).success).toBe(false);
    expect(protocol.roomViewSchema.safeParse({ ...room, keyHash: 'secret' }).success).toBe(false);
    expect(protocol.roomViewSchema.safeParse({ ...room, bannedAccountIds: ['account-3'] }).success).toBe(false);
    expect(protocol.roomViewSchema.safeParse({ ...room, members: [{ ...room.members[0], role: 'demon' }] }).success).toBe(false);
  });

  it.each([
    { members: [room.members[0], room.members[0]] },
    { members: [room.members[0], room.members[1], { accountId: 'account-3', displayName: '查理', seat: 1, joinedAt: 1000 }] },
    { storytellerId: 'missing' },
    { storytellerId: 'account-2' },
    { members: [room.members[0], { ...room.members[1], seat: 3 }] },
    { updatedAt: 999 },
    { memberLimit: 1 },
  ])('rejects an inconsistent room snapshot: %j', (change) => {
    expect(protocol.roomViewSchema.safeParse({ ...room, ...change }).success).toBe(false);
    expect(protocol.roomViewSchema.safeParse({ ...playingRoom, ...change }).success).toBe(false);
  });

  it('accepts each bounded room request and disallows a client-supplied actor', () => {
    const requests = [
      ['room.create', { title: '今晚的钟楼', roomKey: 'Night-26' }],
      ['room.create', { title: '铃'.repeat(64), roomKey: 'Night-26' }],
      ['room.list', { offset: 0, limit: 20 }],
      ['room.join', { roomId: '123456', roomKey: 'Night-26' }],
      ['room.join', { roomId: '123456' }],
      ...['get', 'leave', 'stand', 'start', 'close'].map((action) => [`room.${action}`, { roomId: '123456' }]),
      ['room.sit', { roomId: '123456', seat: 1 }],
      ['room.assignSeat', { roomId: '123456', targetId: 'account-2', seat: 1 }],
      ...['removeFromSeat', 'transferHost', 'transferStoryteller', 'kick', 'ban', 'unban'].map((action) => [
        `room.${action}`, { roomId: '123456', targetId: 'account-2' },
      ]),
      ['room.setVisibility', { roomId: '123456', visibility: 'storyteller' }],
    ];
    for (const [type, payload] of requests) {
      const request = { kind: 'request', version: VERSION, requestId: 'req-1', type, payload };
      expect(protocol.clientMessageSchema.safeParse(request).success, String(type)).toBe(true);
      expect(protocol.clientMessageSchema.safeParse({ ...request, actorId: 'admin' }).success).toBe(false);
    }
  });

  it.each([
    ['room.sit', { roomId: '123456', seat: 0 }],
    ['room.sit', { roomId: '123456', seat: 1.5 }],
    ['room.create', { title: '', seatCount: 21, roomKey: 'Night-26' }],
    ['room.create', { title: '房间' }],
    ['room.create', { title: '房间', roomKey: 'abc' }],
    ['room.create', { title: '房间', roomKey: '密码1234' }],
    ['room.create', { title: '房间', roomKey: 'key with space' }],
    ['room.create', { title: '铃'.repeat(65), roomKey: 'Night-26' }],
    ['room.list', { offset: -1, limit: 1000 }],
    ['room.join', { roomId: '123456', accountId: 'victim', roomKey: 'Night-26' }],
    ['room.join', { roomId: '123456', roomKey: '' }],
    ['room.join', { roomId: '12345', roomKey: 'Night-26' }],
    ['room.join', { roomId: '123456', roomKey: 'Night-26-Ticktale' }],
  ])('rejects invalid request payloads: %s', (type, payload) => {
    expect(protocol.clientMessageSchema.safeParse({ kind: 'request', version: VERSION, requestId: 'req-1', type, payload }).success).toBe(false);
  });
});

describe('game view contracts', () => {
  it('round-trips all three views without inventing fields', () => {
    roundTrip(protocol.publicGameViewSchema, publicGame);
    roundTrip(protocol.playerGameViewSchema, playerGame);
    roundTrip(protocol.storytellerGameViewSchema, storytellerGame);
    roundTrip(protocol.publicGameViewSchema, endedGame);
    roundTrip(protocol.gameViewSchema, publicGame);
    roundTrip(protocol.gameViewSchema, playerGame);
    roundTrip(protocol.gameViewSchema, storytellerGame);
    roundTrip(protocol.nominationRecordSchema, nomination);
    roundTrip(protocol.gameViewSchema, {
      ...publicGame,
      dayState: {
        ...publicGame.dayState,
        nominations: [{ nominator: 1, nominee: 2, votes: -1, result: 'rejected' }],
        pendingExecution: null,
      },
    });
    roundTrip(protocol.gameVerdictSchema, endedGame.verdict);
    roundTrip(protocol.gameLogEntrySchema, logEntry);
    expect(protocol.playerGameViewSchema.parse({
      ...playerGame, self: { seat: 1, identity: null },
    })).toMatchObject({ self: { identity: null } });
  });

  it('accepts signed settled vote counts but rejects non-integers', () => {
    for (const votes of [-20, -1, 0, 21]) {
      expect(
        protocol.nominationRecordSchema.safeParse({ ...nomination, votes, result: 'rejected' }).success,
        String(votes),
      ).toBe(true);
    }
    expect(protocol.nominationRecordSchema.safeParse({ ...nomination, votes: 1.5 }).success).toBe(false);
    expect(
      protocol.nominationRecordSchema.safeParse({ ...nomination, votes: Number.MAX_SAFE_INTEGER + 1 }).success,
    ).toBe(false);
  });

  it('keeps truth out of public and player projections', () => {
    expect(protocol.publicGameViewSchema.safeParse({ ...publicGame, self: playerGame.self }).success).toBe(false);
    expect(protocol.publicGameViewSchema.safeParse({
      ...publicGame, players: [{ seat: 1, alive: true, role: 'imp' }, { seat: 2, alive: true }],
    }).success).toBe(false);
    expect(protocol.playerGameViewSchema.safeParse({
      ...playerGame, players: [{ seat: 1, alive: true, role: 'imp' }, { seat: 2, alive: true }],
    }).success).toBe(false);
    expect(protocol.playerGameViewSchema.safeParse({
      ...playerGame, self: { seat: 1, identity: { role: 'Imp', alignment: 'evil' } },
    }).success).toBe(false);
    expect(protocol.storytellerGameViewSchema.safeParse({
      ...storytellerGame, players: [{ seat: 1, alive: true, alignment: 'good', votes: 1, status: { drunk: false, poisoned: false } }],
    }).success).toBe(false);
  });

  it('rejects inconsistent game snapshots', () => {
    expect(protocol.publicGameViewSchema.safeParse({ ...publicGame, status: 'ended' }).success).toBe(false);
    expect(protocol.publicGameViewSchema.safeParse({
      ...publicGame, verdict: { winner: 'good', reason: 'early' },
    }).success).toBe(false);
    expect(protocol.publicGameViewSchema.safeParse({ ...publicGame, phase: 'day', dayNumber: 0 }).success).toBe(false);
    expect(protocol.publicGameViewSchema.safeParse({
      ...publicGame, players: [{ seat: 1, alive: true }, { seat: 1, alive: false }],
    }).success).toBe(false);
    expect(protocol.playerGameViewSchema.safeParse({ ...playerGame, self: { seat: 3, identity: null } }).success).toBe(false);
    expect(protocol.publicGameViewSchema.safeParse({
      ...publicGame,
      log: [logEntry, { ...logEntry, type: 'vote' }],
    }).success).toBe(false);
    expect(protocol.publicGameViewSchema.safeParse({
      ...publicGame,
      dayState: { nominations: [{ ...nomination, result: 'rejected' }], pendingExecution: 2, dayEnded: false },
    }).success).toBe(false);
    expect(protocol.publicGameViewSchema.safeParse({ ...publicGame, kind: 'spectator' }).success).toBe(false);
  });

  it('bounds log metadata and payloads to what can leave the server', () => {
    for (const type of protocol.GAME_LOG_TYPES) {
      expect(protocol.knownGameLogTypeSchema.safeParse(type).success, type).toBe(true);
      expect(protocol.gameLogEntrySchema.safeParse({ ...logEntry, type }).success, type).toBe(true);
    }
    expect(protocol.gameLogEntrySchema.safeParse({ ...logEntry, type: 'slayerShot' }).success).toBe(true);
    expect(protocol.gameLogEntrySchema.safeParse({ ...logEntry, type: 'SlayerShot' }).success).toBe(false);
    expect(protocol.gameLogEntrySchema.safeParse({ ...logEntry, seq: 0 }).success).toBe(false);
    expect(protocol.gameLogEntrySchema.safeParse({
      ...logEntry, source: { actor: 'plugin', seat: 1 },
    }).success).toBe(true);
    expect(protocol.gameLogEntrySchema.safeParse({ ...logEntry, source: { actor: 'plugin' } }).success).toBe(false);
    expect(protocol.gameLogEntrySchema.safeParse({
      ...logEntry, visibility: { scope: 'player', seat: 1 },
    }).success).toBe(true);
    expect(protocol.gameLogEntrySchema.safeParse({ ...logEntry, data: { action: () => {} } }).success).toBe(false);
    expect(protocol.gameLogEntrySchema.safeParse({ ...logEntry, data: undefined }).success).toBe(false);
  });

  it('keeps the public claim command DTO and logged payload on separate shapes', () => {
    const commandClaim = { type: 'roleGuess', guesses: [{ target: 2, role: 'imp' }] };
    const loggedClaim = {
      type: 'roleGuess', guesses: [{ target: { seat: 2, alive: true }, role: 'imp' }],
    };

    expect(protocol.publicClaimCommandSchema.safeParse(commandClaim).success).toBe(true);
    expect(protocol.publicClaimCommandSchema.safeParse(loggedClaim).success).toBe(false);
    expect(protocol.publicClaimLogClaimSchema.safeParse(loggedClaim).success).toBe(true);
    expect(protocol.publicClaimLogClaimSchema.safeParse(commandClaim).success).toBe(false);

    const loggedData = { seat: 1, claim: loggedClaim };
    roundTrip(protocol.publicClaimLogDataSchema, loggedData);
    roundTrip(protocol.gameLogEntrySchema, { ...logEntry, type: 'publicClaim', data: loggedData });
    expect(protocol.publicClaimLogDataSchema.safeParse({ seat: 1, claim: commandClaim }).success).toBe(false);
  });

  it('accepts sealed logs whose entries were written for other viewers', () => {
    // 封卷后 core 对一切查看者放行全部条目；visibility 只是写侧来源标签，
    // 公开/玩家视图因此可以合法携带 storyteller 或他人座位的条目。
    const sealedLog = [
      logEntry,
      { ...logEntry, seq: 2, type: 'death', visibility: { scope: 'storyteller' } },
      { ...logEntry, seq: 3, type: 'learn', visibility: { scope: 'player', seat: 2 } },
    ];
    expect(protocol.publicGameViewSchema.parse({ ...publicGame, log: sealedLog }).log).toEqual(sealedLog);
    expect(protocol.playerGameViewSchema.parse({ ...playerGame, log: sealedLog }).log).toEqual(sealedLog);
    const event = {
      kind: 'event', version: VERSION, roomId: room.id, sequence: 4,
      type: 'game.updated', payload: { ...playerGame, log: sealedLog },
    };
    expect(protocol.gameUpdatedEventSchema.parse(event)).toEqual(event);
  });
});

describe('game command contracts', () => {
  const commands = [
    { type: 'enterDay' },
    { type: 'endDay' },
    { type: 'enterNight' },
    { type: 'endNominations' },
    { type: 'nominate', nominee: 2 },
    { type: 'publicClaim', claim: { type: 'statement', text: '我是洗衣妇' } },
    { type: 'publicClaim', claim: { type: 'roleGuess', guesses: [{ target: 2, role: 'imp' }] } },
    { type: 'publicClaim', claim: { type: 'custom', tag: 'goblin' } },
    { type: 'publicClaim', claim: { type: 'custom', tag: 'goblin', text: '今天被处决我获胜' } },
    { type: 'storytellerKill', target: 2 },
    { type: 'forceEnd', winner: 'good', reason: '反方放弃' },
  ];

  it('round-trips bounded commands and derives the actor from the session', () => {
    for (const command of commands) {
      roundTrip(protocol.gameCommandSchema, command);
      const request = gameRequest(command);
      expect(protocol.clientMessageSchema.parse(request)).toEqual(request);
      expect(protocol.clientMessageSchema.safeParse({
        ...request, payload: { ...request.payload, actorId: 'account-2' },
      }).success).toBe(false);
      expect(protocol.clientMessageSchema.safeParse({
        ...request, payload: { ...request.payload, command: { ...command, actor: { kind: 'storyteller' } } },
      }).success).toBe(false);
    }
  });

  it.each([
    { type: 'castVote', seat: 1 },
    { type: 'nominate', nominee: 0 },
    { type: 'nominate', nominee: 21 },
    { type: 'nominate', nominee: 1.5 },
    { type: 'storytellerKill', target: 21 },
    { type: 'forceEnd', winner: 'good', reason: '' },
    { type: 'forceEnd', winner: 'neutral', reason: '平局' },
    { type: 'publicClaim', claim: { type: 'statement', text: '' } },
    { type: 'publicClaim', claim: { type: 'roleGuess', guesses: [] } },
    { type: 'publicClaim', claim: { type: 'roleGuess', guesses: [{ target: 2, role: 'Imp' }] } },
    { type: 'publicClaim', claim: { type: 'custom', tag: '1goblin' } },
    { type: 'endDay', target: 2 },
  ])('rejects invalid commands: %j', (command) => {
    expect(protocol.clientMessageSchema.safeParse(gameRequest(command)).success).toBe(false);
  });

  it('keeps forceEnd and verdict reason bounds on the same code-point limit', () => {
    const atLimit = '😀'.repeat(128);
    const overLimit = '😀'.repeat(129);
    expect(protocol.gameCommandSchema.safeParse({ type: 'forceEnd', winner: 'good', reason: atLimit }).success).toBe(true);
    expect(protocol.gameVerdictSchema.safeParse({ winner: 'good', reason: atLimit }).success).toBe(true);
    expect(protocol.publicGameViewSchema.safeParse({
      ...publicGame, status: 'ended', verdict: { winner: 'good', reason: atLimit },
    }).success).toBe(true);
    expect(protocol.gameCommandSchema.safeParse({ type: 'forceEnd', winner: 'good', reason: overLimit }).success).toBe(false);
    expect(protocol.gameVerdictSchema.safeParse({ winner: 'good', reason: overLimit }).success).toBe(false);
  });
});

describe('decision contracts', () => {
  it('round-trips pending decisions and side-channel answers', () => {
    roundTrip(protocol.pendingDecisionSchema, pendingDecision);
    roundTrip(protocol.pendingDecisionSchema, {
      id: 'dec1', kind: 'storyteller', question: { type: 'pick', prompt: '选择一名玩家' },
    });
    roundTrip(protocol.pendingDecisionSchema, {
      ...pendingDecision, kind: 'choose', question: { type: 'choosePlayers', prompt: '选择一名玩家' },
    });
    roundTrip(protocol.decisionAnswerRequestSchema, { roomId: '123456', decisionId: pendingDecision.id, answer: 'inFavor' });
    roundTrip(protocol.decisionAnswerRequestSchema, {
      roomId: '123456', decisionId: pendingDecision.id, answer: { seat: 2 },
    });
    roundTrip(protocol.decisionAbandonRequestSchema, { roomId: '123456', decisionId: pendingDecision.id });

    for (const message of [
      { type: 'game.decision.answer', payload: { roomId: '123456', decisionId: pendingDecision.id, answer: 'inFavor' } },
      { type: 'game.decision.abandon', payload: { roomId: '123456', decisionId: pendingDecision.id } },
    ]) {
      const request = { kind: 'request', version: VERSION, requestId: 'req-1', ...message };
      expect(protocol.clientMessageSchema.parse(request)).toEqual(request);
      expect(protocol.clientMessageSchema.safeParse({ ...request, actorId: 'account-2' }).success).toBe(false);
    }
  });

  it('rejects unknown decisions, foreign answers and non-JSON questions', () => {
    expect(protocol.pendingDecisionSchema.safeParse({ ...pendingDecision, kind: 'secret' }).success).toBe(false);
    expect(protocol.pendingDecisionSchema.safeParse({ ...pendingDecision, ownerSeat: 0 }).success).toBe(false);
    expect(protocol.pendingDecisionSchema.safeParse({ ...pendingDecision, id: 'bad id!' }).success).toBe(false);
    expect(protocol.pendingDecisionSchema.safeParse({
      ...pendingDecision, question: { prompt: 'x', schema: () => {} },
    }).success).toBe(false);
    expect(protocol.decisionAnswerRequestSchema.safeParse({
      roomId: '123456', decisionId: pendingDecision.id, answer: 'inFavor', ownerSeat: 3,
    }).success).toBe(false);
  });

  it('couples decision kind with owner seat', () => {
    const question = { type: 'vote', nominee: { seat: 2, alive: true } };
    expect(protocol.pendingDecisionSchema.safeParse({
      id: 'dec1', kind: 'storyteller', ownerSeat: 3, question,
    }).success).toBe(false);
    expect(protocol.pendingDecisionSchema.safeParse({
      id: 'dec1', kind: 'choose', question,
    }).success).toBe(false);
    expect(protocol.pendingDecisionSchema.safeParse({
      id: 'dec1', kind: 'vote', question,
    }).success).toBe(false);
    expect(protocol.pendingDecisionSchema.safeParse({
      id: 'dec1', kind: 'storyteller', question,
    }).success).toBe(true);
    expect(protocol.pendingDecisionSchema.safeParse({
      id: 'dec1', kind: 'choose', ownerSeat: 2, question,
    }).success).toBe(true);
  });
});

describe('message envelopes', () => {
  it('accepts correlated responses, room events, game events and acknowledgements', () => {
    expect(protocol.serverMessageSchema.parse({ kind: 'response', version: VERSION, requestId: 'req-1', ok: true, result: room })).toMatchObject({ ok: true });
    expect(protocol.serverMessageSchema.parse({ kind: 'response', version: VERSION, requestId: 'req-1', ok: false, error: { code: 'forbidden', message: 'not allowed' } })).toMatchObject({ ok: false });
    expect(protocol.serverMessageSchema.parse({ kind: 'event', version: VERSION, roomId: room.id, sequence: 1, type: 'room.updated', payload: room })).toMatchObject({ sequence: 1 });
    expect(protocol.serverMessageSchema.parse({
      kind: 'event', version: VERSION, roomId: room.id, sequence: 2, type: 'game.updated', payload: publicGame,
    })).toMatchObject({ sequence: 2 });
    expect(protocol.serverMessageSchema.parse({
      kind: 'event', version: VERSION, roomId: room.id, sequence: 3, type: 'game.decision.pending', payload: pendingDecision,
    })).toMatchObject({ sequence: 3 });
    expect(protocol.clientMessageSchema.parse({ kind: 'ack', version: VERSION, roomId: room.id, sequence: 1 })).toMatchObject({ kind: 'ack' });
  });

  it('round-trips start, command and decision responses', () => {
    const start = { kind: 'response', version: VERSION, requestId: 'req-1', ok: true, result: { room: playingRoom, game: publicGame } };
    expect(protocol.serverMessageSchema.parse(start)).toEqual(start);
    const command = { kind: 'response', version: VERSION, requestId: 'req-2', ok: true, result: storytellerGame };
    expect(protocol.serverMessageSchema.parse(command)).toEqual(command);
    const decision = { kind: 'response', version: VERSION, requestId: 'req-3', ok: true, result: { ok: true } };
    expect(protocol.serverMessageSchema.parse(decision)).toEqual(decision);
    expect(protocol.serverResponseSchema.safeParse({
      ...start, result: { room: room, game: { ...publicGame, roomId: 'other' } },
    }).success).toBe(false);
  });

  it('rejects unsupported versions, mismatched event rooms and exception details', () => {
    expect(protocol.clientMessageSchema.safeParse({ kind: 'ack', version: VERSION + 1, roomId: room.id, sequence: 1 }).success).toBe(false);
    expect(protocol.serverMessageSchema.safeParse({ kind: 'event', version: VERSION, roomId: 'other', sequence: 1, type: 'room.updated', payload: room }).success).toBe(false);
    expect(protocol.serverMessageSchema.safeParse({
      kind: 'event', version: VERSION, roomId: 'other', sequence: 2, type: 'game.updated', payload: publicGame,
    }).success).toBe(false);
    expect(protocol.serverMessageSchema.safeParse({
      kind: 'event', version: VERSION, roomId: room.id, type: 'game.decision.pending', payload: pendingDecision,
    }).success).toBe(false);
    expect(protocol.apiErrorSchema.safeParse({ code: 'internal-error', message: 'failed', stack: 'secret' }).success).toBe(false);
    expect(protocol.apiErrorSchema.safeParse({ code: 'random-error', message: 'failed' }).success).toBe(false);
  });

  it('advertises the upgraded protocol version', () => {
    expect(VERSION).toBe(2);
  });
});

describe('game error codes', () => {
  it.each([
    'room-started', 'wrong-room-key', 'join-cooldown',
    'game-already-started', 'game-not-started', 'invalid-game-setup', 'invalid-script',
    'invalid-player-count', 'invalid-role-assignment', 'unfilled-seats',
    'invalid-game-command', 'command-not-allowed', 'game-ended', 'wrong-phase', 'day-ended', 'decision-pending',
    'invalid-nomination', 'already-nominated', 'nominator-dead',
    'decision-not-found', 'invalid-decision-answer', 'decision-not-owner', 'decision-closed',
  ])('accepts %s as a stable error code', (code) => {
    expect(protocol.apiErrorCodeSchema.parse(code)).toBe(code);
  });
});
