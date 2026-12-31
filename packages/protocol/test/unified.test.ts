import { describe, expect, it } from 'vitest';
import { actionCardSchema, clientRequestSchema, loginRequestSchema, PROTOCOL_VERSION, gameSchema, decisionSchema, setupSchema, configurationSchema, operationFailedEventSchema, nominationRecordSchema, journalPageSchema, JOURNAL_PAGE_SIZE, serverResponseSchema } from '../src/index.js';

describe('canonical transport', () => {
  it('keeps storyteller card details out of strict player cards and historical decisions', () => {
    const card = { viewer:'storyteller',cardId:'action:1:0',actionId:'action:1',groupId:'night:1:0',stepIndex:0,phaseKey:'N1',
      family:'review',stage:'settled',revision:1,canSubmit:false,content:{type:'status',key:'history.settled'},
      storytellerDetails:{actualRoleId:'drunk',reference:{poisoned:true},questionKind:'storyteller',questionType:'confirmation'} };
    expect(actionCardSchema.safeParse(card).success).toBe(true);
    expect(actionCardSchema.safeParse({...card,viewer:'player'}).success).toBe(false);
    const {storytellerDetails,...base}=card;
    const own={...base,viewer:'player',stage:'completed',choiceOperation:'kill',choiceIndex:2,choiceTotal:3};
    expect(actionCardSchema.safeParse(own).success).toBe(true);
    for (const patch of [{choiceIndex:0},{choiceTotal:21},{choiceIndex:4},{choiceOperation:'private-marker'}])
      expect(actionCardSchema.safeParse({...own,...patch}).success).toBe(false);
    for(const privateField of [{reference:{}},{storytellerDetails},{actualRoleId:'drunk'},{decisionId:'consumed'}])
      expect(actionCardSchema.safeParse({...own,...privateField}).success).toBe(false);
    expect(actionCardSchema.safeParse({...own,canSubmit:true,decisionId:'consumed'}).success).toBe(false);
  });
  it('accepts an explicit boolean routine confirmation setting and rejects extra authority fields', () => {
    const request={version:PROTOCOL_VERSION,kind:'request',requestId:'routine',type:'room.setRoutineConfirmation',payload:{roomId:'100001',confirmRoutineActions:false}};
    expect(clientRequestSchema.safeParse(request).success).toBe(true);
    expect(clientRequestSchema.safeParse({...request,payload:{...request.payload,actorSeat:1}}).success).toBe(false);
    expect(clientRequestSchema.safeParse({...request,payload:{roomId:'100001'}}).success).toBe(false);
  });
  it('updates a complete delay range and rejects partial or invalid ranges', () => {
    const request = { version: PROTOCOL_VERSION, kind: 'request', requestId: 'delay', type: 'room.setDeliveryDelay',
      payload: { roomId: '100001', minSeconds: 10, maxSeconds: 30 } };
    expect(clientRequestSchema.safeParse(request).success).toBe(true);
    expect(clientRequestSchema.safeParse({ ...request, payload: { roomId: '100001', minSeconds: 0, maxSeconds: 0 } }).success).toBe(true);
    for (const payload of [
      { minSeconds: 10 }, { maxSeconds: 30 }, { minSeconds: 30, maxSeconds: 10 },
      { minSeconds: -1, maxSeconds: 10 }, { minSeconds: 0.5, maxSeconds: 10 },
      { minSeconds: 0, maxSeconds: Number.MAX_SAFE_INTEGER }, { minSeconds: 0, maxSeconds: 0, aiOnly: true },
    ]) expect(clientRequestSchema.safeParse({ ...request, payload: { roomId: '100001', ...payload } }).success).toBe(false);
  });
  it('accepts speech presets and independently validates both optional gap ranges', () => {
    const request = { version: PROTOCOL_VERSION, kind: 'request', requestId: 'speech', type: 'room.setAiSpeech' };
    const valid = { roomId: '100001', preset: 'brisk' };
    const publicGap = { minSeconds: 0.5, maxSeconds: 30 };
    const ambientGap = { minSeconds: 4.5, maxSeconds: 4.5 };
    for (const payload of [valid, { ...valid, preset: 'balanced', publicGap }, { ...valid, preset: 'relaxed', publicGap, ambientGap }]) {
      expect(clientRequestSchema.safeParse({ ...request, payload }).success).toBe(true);
    }
    for (const patch of [
      { preset: 'slow' }, { preset: undefined }, { actorId: 'host' },
      { publicGap: { minSeconds: 2, maxSeconds: 1 } }, { ambientGap: { minSeconds: 2, maxSeconds: 1 } },
      { publicGap: { minSeconds: 0.49, maxSeconds: 4 } }, { ambientGap: { minSeconds: 10, maxSeconds: 30.01 } },
      { publicGap: { minSeconds: 1 } }, { ambientGap: { ...ambientGap, unit: 'seconds' } },
    ]) expect(clientRequestSchema.safeParse({ ...request, payload: { ...valid, ...patch } }).success).toBe(false);
  });
  it('preserves saved speech settings in preparation responses and defaults legacy responses', () => {
    const setup = { script: null, seatCount: 5, deliveryDelay: { minSeconds: 0, maxSeconds: 0 }, readiness: { scriptSelected: false, seatCountInRange: false, allSeatsOccupied: false, allSeatsPreset: false, assignmentValid: false, canStart: false } };
    const aiSpeech = { preset: 'relaxed', ambientGap: { minSeconds: 8, maxSeconds: 12 } };
    const response = { version: PROTOCOL_VERSION, kind: 'response', requestId: 'setup', ok: true };
    expect(serverResponseSchema.parse({ ...response, result: { ...setup, aiSpeech } })).toEqual({ ...response, result: { ...setup, aiSpeech } });
    expect(setupSchema.parse(setup)).toEqual({ ...setup, aiSpeech: { preset: 'balanced' } });
    const configuration = { ...setup, rolePresets: [], pendingChoices: [] };
    expect(configurationSchema.parse(configuration)).toEqual({ ...configuration, aiSpeech: { preset: 'balanced' } });
    expect(configurationSchema.parse({ ...configuration, aiSpeech })).toEqual({ ...configuration, aiSpeech });
  });
  it('accepts an owner private vote policy with a valid known master', () => {
    const game = { id: 'game', lifecycle: 'running', busy: true, phase: 'day', dayNumber: 1,
      players: [{ seat: 1, alive: true }, { seat: 2, alive: true }], self: { seat: 1, role: 'butler', alignment: 'good' },
      journalHead: 0, journalEpoch: 'game:seat1', decisions: [], voting: { id: 'vote', nominator: 1, nominee: 2, order: [1, 2], cursor: 0, deadline: 1000, ballots: [] },
      nominations: [], pendingExecution: null, executionResolved: false, verdict: null,
      butlerVote: { master: 2, unlocked: false } };
    expect(gameSchema.safeParse(game).success).toBe(true);
    expect(gameSchema.safeParse({ ...game, butlerVote: { master: null, unlocked: false } }).success).toBe(true);
    for (const patch of [
      { self: undefined }, { voting: null },
      { players: [{ seat: 1, alive: false }, { seat: 2, alive: true }] },
      { butlerVote: { master: 1, unlocked: false } }, { butlerVote: { master: 3, unlocked: false } },
      { butlerVote: { master: null, unlocked: true } },
    ]) expect(gameSchema.safeParse({ ...game, ...patch }).success).toBe(false);
  });
  it('accepts bounded timing edits and rejects unknown keys and invalid values', () => {
    const request = { version: PROTOCOL_VERSION, kind: 'request', requestId: 'time-1', type: 'room.setTime', payload: { roomId: '100001', key: 'chat', value: 120 } };
    expect(clientRequestSchema.safeParse(request).success).toBe(true);
    for (const payload of [{ key: 'chat', value: 59 }, { key: 'chat', value: 600.5 }, { key: 'vote', value: 31 }, { key: 'unknown', value: 60 }]) {
      expect(clientRequestSchema.safeParse({ ...request, payload: { roomId: '100001', ...payload } }).success).toBe(false);
    }
  });
  it('accepts legacy voting snapshots and an anonymous pause only for an open player ballot', () => {
    const voting = { id: 'vote', nominator: 1, nominee: 2, order: [1, 2], cursor: 0, deadline: 1000, ballots: [] };
    const game = { id: 'game', lifecycle: 'running', busy: true, phase: 'day', dayNumber: 1, dayStage: 'vote',
      players: [{ seat: 1, alive: true }, { seat: 2, alive: true }], self: { seat: 1, role: 'monk', alignment: 'good' },
      journalHead: 0, journalEpoch: 'game:seat1', decisions: [], voting, nominations: [], pendingExecution: null, executionResolved: false, verdict: null };
    expect(gameSchema.parse(game).voting).toEqual(voting);
    const paused = { ...game, voting: { ...voting, writePaused: true } };
    expect(gameSchema.parse(paused).voting).toEqual(paused.voting);
    expect(gameSchema.safeParse({ ...paused, self: undefined }).success).toBe(false);
    expect(gameSchema.safeParse({ ...paused, voting: { ...paused.voting, cursor: 1 } }).success).toBe(false);
    expect(gameSchema.safeParse({ ...paused, voting: { ...paused.voting, writePaused: { actor: 2 } } }).success).toBe(false);
  });
  it('restores Storyteller nominations and votes without creating a player seat', () => {
    const pair = { nominator: 1, nominee: 0 };
    const voting = { ...pair, id: 'vote', order: [1, 2], cursor: 0, deadline: 1000, ballots: [] };
    const game = { id: 'game', lifecycle: 'running', busy: true, phase: 'day', dayNumber: 1,
      players: [{ seat: 1, alive: true }, { seat: 2, alive: true }],
      self: { seat: 1, role: 'monk', alignment: 'good', nominationCandidates: [1, 2, 0] },
      journalHead: 0, journalEpoch: 'game:seat1', decisions: [], voting: null,
      nominations: [], pendingExecution: null, executionResolved: false, verdict: null };
    for (const patch of [
      { pendingNomination: pair }, { voting },
      { pendingNomination: { nominator: 0, nominee: 1 } },
      { voting: { ...voting, nominator: 0, nominee: 1 } },
      { nominations: [{ nominator: 6, nominee: 1, result: 'rejected', votes: 1 }] },
      { nominations: [{ ...pair, result: 'passed', votes: 2 }], pendingExecution: 0 },
    ]) expect(gameSchema.parse({ ...game, ...patch })).toMatchObject(patch);
    for (const patch of [
      { pendingNomination: { nominator: 0, nominee: 0 } }, { voting: { ...voting, order: [0, 1, 2] } },
      { pendingNomination: { nominator: 6, nominee: 1 } },
      { players: [...game.players, { seat: 0, alive: true }] }, { pendingExecution: 0 },
    ]) expect(gameSchema.safeParse({ ...game, ...patch }).success).toBe(false);
  });
  it('combines required captcha with optional browser identity', () => {
    expect(loginRequestSchema.safeParse({ username: 'person', password: 'password', captchaId: 'challenge', captcha: 'ABCDE', browserId: 'browser-123456789' }).success).toBe(true);
    expect(loginRequestSchema.safeParse({ username: 'person', password: 'password', browserId: 'browser-123456789' }).success).toBe(false);
  });
  it('accepts complete final distribution and rejects removed preparation commands', () => {
    const request = { version: PROTOCOL_VERSION, kind: 'request', requestId: 'request-1', type: 'game.start', payload: { roomId: '100001' } };
    expect(clientRequestSchema.safeParse(request).success).toBe(true);
    const configuration = { seatCount: 5, script: { id: 'tb', name: '暗流涌动', roles: ['imp'], minPlayers: 5, maxPlayers: 15 }, times: { night: 45, chat: 300, nomination: 30, debate: 60, vote: 5 }, rolePresets: [{ seat: 1, role: 'imp' }] };
    expect(clientRequestSchema.safeParse({ ...request, payload: { roomId: '100001', configuration } }).success).toBe(true);
    expect(clientRequestSchema.safeParse({ ...request, payload: { roomId: '100001', configuration: { ...configuration, times: { ...configuration.times, chat: 1 } } } }).success).toBe(false);
    expect(clientRequestSchema.safeParse({ ...request, payload: { ...request.payload, seats: [] } }).success).toBe(false);
    for (const [type, payload] of [
      ['room.presetRole', { roomId: '100001', seat: 1, role: 'imp' }],
      ['room.clearRolePreset', { roomId: '100001', seat: 1 }],
      ['room.setRoleChoice', { roomId: '100001', seat: 1, requirementId: 'disguise', value: 'soldier' }],
      ['room.randomizeRoles', { roomId: '100001' }],
    ]) expect(clientRequestSchema.safeParse({ ...request, type, payload }).success).toBe(false);
  });
  it('pages journals by offset while keeping the page size server-owned', () => {
    const base = { version: PROTOCOL_VERSION, kind: 'request', requestId: 'log-1', type: 'session.journal' };
    expect(clientRequestSchema.safeParse({ ...base, payload: { roomId: '100001', epoch: 'game:public', afterOffset: 0 } }).success).toBe(true);
    expect(clientRequestSchema.safeParse({ ...base, payload: { roomId: '100001', epoch: 'game:public', afterOffset: -1 } }).success).toBe(false);
    expect(clientRequestSchema.safeParse({ ...base, payload: { roomId: '100001', epoch: 'game:public', afterOffset: 0, limit: JOURNAL_PAGE_SIZE } }).success).toBe(false);
    // Truth deliveries can retain out-of-order chronological metadata.
    const view = { entries: [{ id: 'j6', seq: 6, day: 1, phase: 'night', category: 'process', audience: { kind: 'public' }, event: { type: 'game.started' } }, { id: 'j5', seq: 5, day: 1, phase: 'night', category: 'process', audience: { kind: 'public' }, event: { type: 'game.started' } }], head: 2, epoch: 'game:public', hasMore: false };
    expect(journalPageSchema.parse(view)).toEqual(view);
    expect(journalPageSchema.safeParse({ ...view, head: 1 }).success).toBe(false);
    expect(journalPageSchema.safeParse({ ...view, entries: [view.entries[0], view.entries[0]] }).success).toBe(false);
    const oversized = {
      entries: Array.from({ length: JOURNAL_PAGE_SIZE + 1 }, (_, index) => ({ id: `j${index+1}`, seq: index + 1, day: 1, phase: 'night', category: 'process', audience: { kind: 'public' }, event: { type: 'game.started' } })),
      head: JOURNAL_PAGE_SIZE + 1, epoch: 'game:public', hasMore: false,
    };
    expect(journalPageSchema.safeParse(oversized).success).toBe(false);
  });
  it('validates projected game consistency and decision ownership', () => {
    const game = { id: 'game', lifecycle: 'running', busy: false, phase: 'day', dayNumber: 1, players: [{ seat: 1, alive: true }], journalHead: 0, journalEpoch: "game:public", decisions: [], voting: null, nominations: [], pendingExecution: null, executionResolved: false, verdict: null };
    expect(gameSchema.safeParse(game).success).toBe(true);
    expect(gameSchema.safeParse({ ...game, players: [...game.players, ...game.players] }).success).toBe(false);
    expect(gameSchema.safeParse({ ...game, dayNumber: 0 }).success).toBe(false);
    expect(gameSchema.safeParse({ ...game, self: { seat: 2, role: null, alignment: null } }).success).toBe(false);
    const decision = { id: 'game:setup:1', kind: 'storyteller', type: 'choosePlayer', prompt: 'Choose', canAnswer: true, candidates: [1], min: 1, max: 1, roles: [], pairs: [], allowNone: false };
    expect(decisionSchema.safeParse(decision).success).toBe(true);
    const grant = { ...decision, kind: 'choose', ownerSeat: 1, candidates: [1, 2], min: 0, max: 2, allowedCounts: [0, 2], grantedByOther: true, choiceOperation: 'exchange' };
    expect(decisionSchema.parse(grant)).toEqual(grant);
    expect(decisionSchema.safeParse({ ...grant, choiceOperation: 'kill', choiceIndex: 2, choiceTotal: 3 }).success).toBe(true);
    for (const patch of [{ choiceIndex: 0 }, { choiceTotal: 21 }, { choiceIndex: 3, choiceTotal: 2 }, { choiceOperation: 'private-marker' }])
      expect(decisionSchema.safeParse({ ...grant, ...patch }).success).toBe(false);
    for (const allowedCounts of [[], [2], [0, 2, 2], [0, 2, 3]]) {
      expect(decisionSchema.safeParse({ ...grant, allowedCounts }).success).toBe(false);
    }
    expect(decisionSchema.safeParse({ ...decision, grantedByOther: true }).success).toBe(false);
    expect(decisionSchema.safeParse({ ...grant, abilityRole: 'private-marker' }).success).toBe(false);
    const roleChoice = { ...decision, kind: 'choose', type: 'chooseRole', ownerSeat: 1, roles: ['imp'], allowNone: true };
    expect(decisionSchema.parse(roleChoice).allowNone).toBe(true);
    expect(decisionSchema.safeParse({ ...roleChoice, type: 'chooseAlignment' }).success).toBe(false);
    expect(decisionSchema.safeParse({ ...decision, ownerSeat: 1 }).success).toBe(false);
    expect(decisionSchema.safeParse({ ...decision, kind: 'choose' }).success).toBe(false);
    expect(decisionSchema.safeParse({ ...decision, kind: 'secret' }).success).toBe(false);
  });
  it('strictly whitelists preparation and asynchronous errors', () => {
    const setup = { script: null, seatCount: 5, deliveryDelay: { minSeconds: 0, maxSeconds: 0 }, aiSpeech: { preset: 'balanced' }, readiness: { scriptSelected: false, seatCountInRange: false, allSeatsOccupied: false, allSeatsPreset: false, assignmentValid: false, canStart: false } };
    expect(setupSchema.parse(setup)).toEqual(setup);
    for (const secret of [{ keyHash: 'secret' }, { rolePresets: [] }, { pendingChoices: [] }, { setupChoices: {} },
      { reservedMinion: 'marionette' }, { canReserveMarionette: true }]) expect(setupSchema.safeParse({ ...setup, ...secret }).success).toBe(false);
    const configuration = { ...setup, rolePresets: [{ seat: 1, role: 'drunk', choices: { disguise: 'soldier' }, requirements: [{ id: 'disguise', prompt: 'Disguise', candidates: ['soldier'], value: 'soldier' }] }], pendingChoices: [] };
    expect(configurationSchema.parse(configuration)).toEqual(configuration);
    const reserved = { ...configuration, reservedMinion: 'marionette', canReserveMarionette: true };
    expect(configurationSchema.parse(reserved)).toEqual(reserved);
    expect(configurationSchema.safeParse({ ...reserved, reservedMinion: 'poisoner' }).success).toBe(false);
    expect(configurationSchema.safeParse({ ...configuration, keyHash: 'secret' }).success).toBe(false);
    const failure = { version: PROTOCOL_VERSION, kind: 'event', type: 'operation.failed', roomId: '123456', requestId: 'start', error: { code: 'internal-error', message: 'Failed' } };
    expect(operationFailedEventSchema.parse(failure)).toEqual(failure);
    expect(operationFailedEventSchema.safeParse({ ...failure, actorId: 'secret' }).success).toBe(false);
    expect(operationFailedEventSchema.safeParse({ ...failure, error: { ...failure.error, stack: 'private' } }).success).toBe(false);
  });
  it.each([
    { nominations: [{ nominator: 1, nominee: 2, votes: 1, result: 'passed' }] },
    { pendingNomination: { nominator: 2, nominee: 1 } },
    { voting: { id: 'vote', nominator: 1, nominee: 1, order: [1], cursor: 2, deadline: 1000, ballots: [] } },
    { voting: { id: 'vote', nominator: 1, nominee: 1, order: [1, 1], cursor: 0, deadline: 1000, ballots: [] } },
    { voting: { id: 'vote', nominator: 1, nominee: 1, order: [1], cursor: 0, deadline: 1000, ballots: [{ seat: 2, raised: true }] } },
    { voting: { id: 'vote', nominator: 1, nominee: 1, order: [1], cursor: 0, deadline: 1000, ballots: [{ seat: 1, raised: true }, { seat: 1, raised: false }] } },
  ])('rejects inconsistent seat and vote references: %j', invalid => {
    const game = { id: 'game', lifecycle: 'running', busy: false, phase: 'day', dayNumber: 1, players: [{ seat: 1, alive: true }], journalHead: 0, journalEpoch: "game:public", decisions: [], voting: null, nominations: [], pendingExecution: null, executionResolved: false, verdict: null };
    expect(gameSchema.safeParse(game).success).toBe(true);
    expect(gameSchema.safeParse({ ...game, ...invalid }).success).toBe(false);
  });
  it('preserves signed safe-integer nomination totals from settlement hooks', () => {
    const nomination = { nominator: 1, nominee: 2, votes: -1, result: 'rejected' };
    for (const votes of [-1, Number.MIN_SAFE_INTEGER, 0, Number.MAX_SAFE_INTEGER]) {
      expect(nominationRecordSchema.parse({ ...nomination, votes }).votes).toBe(votes);
    }
    for (const votes of [Number.MIN_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER + 1, -0.5, NaN, Infinity]) {
      expect(nominationRecordSchema.safeParse({ ...nomination, votes }).success).toBe(false);
    }
  });
});
