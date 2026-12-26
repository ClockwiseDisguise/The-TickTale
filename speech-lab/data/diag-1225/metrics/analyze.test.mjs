import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { measure } from './measure.mjs';

const game = () => ({
  plan: { id: '01-test', scriptId: 'snv', seatCount: 5, times: { nomination: 18 } },
  status: 'completed', playerCalls: [], timeline: [], audit: [],
});
const speech = (seat, atMs, text = '请 2 号回答', stage = 'chat') => ({ kind: 'speech', seat, atMs, text, day: 1, stage });
const round = (atMs, seat, target, voters, result) => [
  { kind: 'nomination', day: 1, seat, target, atMs },
  { kind: 'phase', day: 1, phase: 'day', stage: 'vote', atMs: atMs + 10 },
  { kind: 'vote', day: 1, seat, target, voters, votes: voters.length, threshold: 3, result, atMs: atMs + 20 },
];
const ballot = (seat, props) => ({
  seat, day: 1, taskKind: 'vote', route: 'model', nominator: 4, nominee: 1, attempts: 1,
  modelOutcome: 'ok', raised: true, acceptedOutcome: 'accepted', publishedOutcome: 'published', ...props,
});
const rejected = reason => ({
  modelOutcome: 'aborted', acceptedOutcome: 'rejected', publishedOutcome: 'dropped', cancelReason: reason,
});

test('settled rounds preserve historical leader after tie, count only pre-vote defense and use observed inputs', () => {
  const d = game();
  d.timeline = [
    ...round(0, 4, 1, [2, 3, 4], '通过'), speech(1, 5, '辩护', 'debate'),
    ...round(30, 3, 2, [3], '未通过'), speech(2, 41, '迟到', 'vote'),
    ...round(60, 2, 3, [1, 2, 4], '平票'), ...round(90, 1, 4, [1, 2, 3, 5], '通过'),
    { kind: 'nomination', day: 2, seat: 4, target: 1, atMs: 130 }, // no vote, e.g. Virgin
  ];
  const seen = { day: 1, atMs: 93, taskKind: 'vote', seat: 2, dayCourt: {
    highestVotesToBeat: 3, votesNeededToLead: 4, onBlock: null, voteThreshold: 3,
  } };
  d.playerCalls.push(seen);
  const { aggregate: a } = measure([d]);
  assert.deepEqual(a.defense, { n: 1, d: 4, value: .25 });
  assert.equal(a.rounds.beforeFirst.rounds, 1);
  assert.equal(a.rounds.onBlock.rounds, 2);
  assert.equal(a.rounds.afterTie.rounds, 1);
  assert.equal(a.phaseBOneVotePerGame.n, 1);
  assert.equal(a.risk.tieErrors.value, 0);
  seen.dayCourt.votesNeededToLead = 3;
  assert.equal(measure([d]).aggregate.risk.tieErrors.value, 1);
  delete seen.dayCourt;
  assert.equal(measure([d]).aggregate.risk.tieErrors.value, null);
});

test('combine cursor and deadline once per modeled seat; a retry or fallback can still deliver', () => {
  const d = game();
  d.timeline = round(0, 4, 1, [4, 2], '未通过');
  d.voteStarts = [{ day: 1, nominator: 4, nominee: 1, order: [3, 2, 4, 5, 1] }];
  d.audit = [
    ballot(3, { ...rejected('deadline_exceeded'), prefetched: true, attempts: 0 }),
    ballot(3, rejected('cursor_passed')), ballot(2, rejected('cursor_passed')), ballot(2),
    ballot(4, { route: 'shortcut', attempts: 0, modelOutcome: 'skip' }),
    ballot(5, rejected('deadline_exceeded')), ballot(5, { route: 'fallback', modelOutcome: 'skip', raised: false, attempts: 0 }),
  ];
  const { positions, rounds } = measure([d]).aggregate;
  assert.deepEqual(positions.first.timeout, { n: 1, d: 1, value: 1 });
  assert.equal(positions.first.deadline.value, 1);
  assert.equal(positions.first.cursorPassed.value, 1);
  assert.equal(positions.second.timeout.value, 0);
  assert.equal(positions.later.timeout.value, 0);
  assert.equal(rounds.beforeFirst.modelYes.d, 1);
  assert.equal(rounds.beforeFirst.handSources.shortcut, 1);
  assert.equal(rounds.beforeFirst.handSources.model, 1);
});

test('count pre-send cursor loss and link real prefetch via requestId despite polling jitter', () => {
  const d = game();
  d.timeline = round(100, 4, 1, [4, 2], '未通过');
  d.audit = [
    ballot(3, { ...rejected('cursor_passed'), attempts: 0, orderIndex: 1 }),
    ballot(2, { prefetched: true, requestId: 'early', orderIndex: 0 }),
  ];
  d.playerCalls = [{ seat: 2, requestId: 'early', taskKind: 'vote', atMs: 99, day: 1, httpStatus: 200 }];
  const { positions } = measure([d]).aggregate;
  assert.equal(positions.second.beforeSendMisses, 1);
  assert.equal(positions.second.timeout.value, 1);
  assert.equal(positions.second.transportFailure.value, null);
  assert.equal(positions.unlinkedCalls, 0);
  assert.equal(positions.first.transportFailure.value, 0);
});

test('event-time alignment, death and revival override terminal roles; twin support is a review case', () => {
  const d = game();
  d.trueRoles = [{ seat: 4, role: 'poisoner', alignment: 'evil' }];
  d.roleHistory = [{ atMs: 0, players: [
    { seat: 1, role: 'artist', alignment: 'good', alive: true },
    { seat: 3, role: 'eviltwin', alignment: 'evil', alive: true },
    { seat: 4, role: 'goon', alignment: 'good', alive: true },
  ] }];
  d.roleEvents = [{ type: 'alignment.changed', seat: 4, after: 'evil', atMs: 31 }];
  d.twinPairs = [{ goodSeat: 1, evilSeat: 3, atMs: 1 }];
  d.timeline = [
    ...round(2, 4, 1, [4], '未通过'), ...round(35, 4, 3, [4], '未通过'),
    { kind: 'death', seat: 4, atMs: 10 }, speech(4, 15),
    { kind: 'revive', seat: 4, atMs: 22 }, speech(4, 25),
  ];
  d.audit = [ballot(4, { route: 'shortcut', modelOutcome: 'skip', attempts: 0 })];
  const out = measure([d]);
  assert.equal(out.games[0].state.deadPublic.n, 1);
  assert.equal(out.games[0].state.alignmentChanges[0].atMs, 31);
  assert.equal(out.aggregate.rounds.beforeFirst.evilNominatingEvil, 1);
  assert.equal(out.aggregate.risk.twinSupportForReview, 1);
  assert.equal(out.aggregate.risk.blindTwinVotes, null);
});

test('all public bubbles count once per target and day; measure physical prompt length and token-weighted cache', () => {
  const d = game();
  d.plan.seatCount = 12;
  d.timeline = Array.from({ length: 6 }, (_, i) => speech(2, i, i < 3 ? '11号 11号' : '@10'));
  const c = { taskKind: 'speech', trigger: 'proactive', dayStage: 'nominations', channel: 'public', seat: 2, day: 1,
    httpStatus: 200, userChars: 10, systemChars: 30 };
  d.playerCalls = [
    { ...c, output: { answer: { silent: true } }, usage: { inputTokens: 100, cachedInputTokens: 50 } },
    { ...c, usage: { prompt_tokens: 900, prompt_tokens_details: { cached_tokens: 90 } } },
    { ...c, usage: { inputTokens: 123 } }, { ...c, userChars: 50, httpStatus: null, error: 'secret' },
  ];
  const a = { ...c, route: 'model', attempts: 1, stage: 'nominations' };
  d.audit = [
    { ...a, modelOutcome: 'silent', acceptedOutcome: 'skipped', publishedOutcome: 'not_applicable' },
    { ...a, modelOutcome: 'ok', acceptedOutcome: 'accepted', publishedOutcome: 'published' },
    { ...a, ...rejected('phase_changed') },
    { ...a, ...rejected('deadline_exceeded'), attempts: 0, modelOutcome: 'timeout' },
  ];
  const out = measure([d]);
  assert.equal(out.games[0].publicPeak.seat, 11);
  assert.equal(out.games[0].publicPeak.value, .5);
  assert.equal(out.aggregate.focusedGames.n, 1);
  assert.equal(out.aggregate.prefix4, 3);
  assert.equal(out.aggregate.audit.speechTimeoutBeforeDispatch, 1);
  assert.equal(out.aggregate.proactiveSilence.value, .5);
  assert.equal(out.aggregate.proactiveSilenceHTTP.value, 1 / 3);
  assert.equal(out.aggregate.nominationPhaseCanceled.value, 1 / 3);
  assert.equal(out.aggregate.nominationPhaseFailureProxy.value, .25);
  assert.equal(out.aggregate.cache.value, .14);
  assert.equal(out.aggregate.cache.coverage.value, 2 / 3);
  assert.equal(out.aggregate.prompts.speech.p95, 80);
  assert.equal(out.aggregate.prompts.speech.p50, 40);
  assert.doesNotMatch(JSON.stringify(out), /secret|11号/);
  d.requests = [
    { origin: 'player', httpStatus: 200, usage: { inputTokens: 100, cachedInputTokens: 0 } },
    { origin: 'human', httpStatus: 200, usage: { inputTokens: 500, cachedInputTokens: 400 } },
  ];
  assert.equal(measure([d]).aggregate.cache.value, 0);
});

test('old single near-deadline failure is a proxy; accepted skip, second ask or interrupted day cannot prove a timeout', () => {
  const d = game();
  d.timeline = [{ kind: 'phase', phase: 'day', stage: 'nominations', day: 2, atMs: 0 }];
  const ask = { taskKind: 'nominate', day: 2, atMs: 0, durationMs: 17991, error: 'cancelled', requestId: 'a' };
  d.playerCalls = [ask];
  delete d.audit;
  assert.equal(measure([d]).aggregate.risk.uniqueTimeout.value, null);
  assert.equal(measure([d]).aggregate.risk.uniqueTimeoutProxy.value, 1);
  d.audit = [{ ...ask, route: 'model', attempts: 1, ...rejected('deadline_exceeded') }];
  assert.equal(measure([d]).aggregate.risk.uniqueTimeout.value, 1);
  d.audit.push({ ...ask, route: 'model', attempts: 1, requestId: 'b', modelOutcome: 'skip', acceptedOutcome: 'skipped' });
  assert.equal(measure([d]).aggregate.risk.uniqueTimeout.value, 0);
  d.status = 'stopped';
  assert.equal(measure([d]).aggregate.risk.emptyDays.length, 0);
});

test('CLI reads two cohorts without changing inputs or replacing an existing summary', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-metrics-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'raw'));
  const body = JSON.stringify(game());
  const input = path.join(dir, 'raw/01-sample.json');
  const output = path.join(dir, 'summary.json');
  fs.writeFileSync(input, body);
  const run = () => spawnSync(process.execPath, [path.join(import.meta.dirname, 'analyze.mjs'),
    '--input', dir, '--baseline', input, '--out', output], { encoding: 'utf8' });
  assert.equal(run().status, 0);
  const result = fs.readFileSync(output, 'utf8');
  assert.equal(JSON.parse(result).baseline.aggregate.samples, 1);
  assert.notEqual(run().status, 0);
  assert.equal(fs.readFileSync(input, 'utf8'), body);
  assert.equal(fs.readFileSync(output, 'utf8'), result);
});
