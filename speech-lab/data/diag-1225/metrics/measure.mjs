import { courts, nominationDays, replay } from './court.mjs';

const count = (rows, test) => rows.filter(test).length;
const sum = (rows, get) => rows.reduce((total, row) => total + get(row), 0);
const rate = (n, d) => ({ n, d, value: d ? n / d : null });
const fraction = (rows, test) => rate(count(rows, test), rows.length);
const largest = rows => rows.length ? Math.max(...rows) : null;
const failed = c => c.httpStatus !== 200 || Boolean(c.error);
const proactive = a => a.taskKind === 'speech' && a.channel === 'public' && a.trigger === 'proactive';
const duringNominations = a => (a.dayStage ?? a.stage) === 'nominations';
const taskGroup = c => ['speech', 'vote', 'nominate'].includes(c.taskKind) ? c.taskKind : 'action';
const script = id => ['tb', 'bmr', 'snv'].includes(id) ? id : 'other';

function distribution(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const percentile = p => sorted[Math.ceil(sorted.length * p) - 1] ?? null;
  return { count: sorted.length, missing: values.length - sorted.length, p50: percentile(.5), p95: percentile(.95), max: sorted.at(-1) ?? null };
}

function cache(calls) {
  const measured = [];
  const successful = calls.filter(c => !failed(c));
  for (const { usage } of successful) {
    const input = usage?.inputTokens ?? usage?.prompt_tokens ?? usage?.input_tokens;
    const cached = usage?.cachedInputTokens ?? usage?.prompt_tokens_details?.cached_tokens
      ?? usage?.input_tokens_details?.cached_tokens ?? usage?.prompt_cache_hit_tokens;
    if (Number.isInteger(input) && input > 0 && Number.isInteger(cached) && cached >= 0 && cached <= input) {
      measured.push({ input, cached });
    }
  }
  return {
    ...rate(sum(measured, r => r.cached), sum(measured, r => r.input)),
    coverage: rate(measured.length, successful.length),
  };
}

// The 12/25 metric uses delivered AI public bubbles and days with at least six such bubbles.
// Keep it stable across runs. Never emit generated text, prompts, identities or provider errors.
function publicMetrics(pub, totalSeats) {
  const days = new Map();
  const prefixes = { four: new Map(), six: new Map() };
  for (const e of pub) {
    const day = days.get(e.day) ?? { count: 0, targets: new Map() };
    day.count++;
    const seats = new Set([...e.text.matchAll(/(?<!\d)(\d{1,2})\s*号|@(\d{1,2})(?!\d)/gu)]
      .map(m => Number(m[1] ?? m[2])).filter(s => s >= 1 && s <= totalSeats && s !== e.seat));
    for (const seat of seats) day.targets.set(seat, (day.targets.get(seat) ?? 0) + 1);
    days.set(e.day, day);
    for (const [key, length] of [['four', 4], ['six', 6]]) {
      const term = e.seat + '|' + [...e.text.trim()].slice(0, length).join('');
      prefixes[key].set(term, (prefixes[key].get(term) ?? 0) + 1);
    }
  }
  const eligible = [...days].filter(([, d]) => d.count >= 6);
  const peaks = eligible.map(([day, d]) => {
    const [seat, n] = [...d.targets].sort((a, b) => b[1] - a[1])[0] ?? [null, 0];
    return { day, seat, ...rate(n, d.count) };
  });
  return {
    peak: peaks.sort((a, b) => b.value - a.value)[0] ?? null, eligibleDays: peaks.length,
    prefix4: largest([...prefixes.four.values()]), prefix6: largest([...prefixes.six.values()]),
  };
}

function observe(game, ordinal) {
  const { plan } = game;
  if (!Number.isInteger(plan?.seatCount) || !Array.isArray(game.timeline) || !Array.isArray(game.playerCalls)) {
    throw Error('Expected diagnostic plan, timeline and playerCalls');
  }
  const timeline = [...game.timeline].sort((a, b) => a.atMs - b.atMs);
  const state = replay(game, timeline);
  const pub = timeline.filter(e => e.kind === 'speech' && !e.isHuman);
  const direct = timeline.filter(e => e.kind === 'private_speech' && e.channel === 'direct' && !e.isHuman);
  const evil = timeline.filter(e => e.kind === 'private_speech' && e.channel === 'evil' && !e.isHuman);
  const rounds = courts(game, timeline, state);
  const id = /^\d{2,4}(?=-|$)/u.exec(plan.id)?.[0] ?? String(ordinal + 1);
  const humanSeat = Number.isInteger(plan.human?.seat) ? plan.human.seat : null;
  return {
    id, script: script(plan.scriptId), seats: plan.seatCount, humanSeat,
    completed: game.status === 'completed', audited: Array.isArray(game.audit),
    calls: game.playerCalls, audit: game.audit ?? [], rounds, days: nominationDays(game, timeline),
    // New archives clone usage at the transport boundary, including replies cancelled before parsing.
    usageRecords: game.requests?.filter(r => r.origin === 'player') ?? game.playerCalls,
    unlinkedVotes: game.playerCalls.filter(c => c.taskKind === 'vote').length
      - sum(rounds, r => sum(r.rows, row => row.requests)),
    evidence: state.evidence, changes: state.changes,
    nominations: count(timeline, e => e.kind === 'nomination'), revivals: count(timeline, e => e.kind === 'revive'),
    public: pub.length, dead: count(pub, e => !state.at(e.seat, e.atMs).alive),
    private: direct.length, evil: evil.length, ...publicMetrics(pub, plan.seatCount),
    humanVotes: game.humanVotes ?? [],
    goodTwinExecuted: game.verdict?.reason === 'good-twin-executed',
  };
}

function breakdown(rows, field, allowed) {
  return Object.fromEntries(allowed.map(value => [value, count(rows, e => e[field] === value)]));
}

function stages(audit) {
  const model = audit.filter(a => a.route === 'model');
  return {
    prefetchPublished: fraction(model.filter(e => e.taskKind === 'vote' && e.prefetched), e => e.publishedOutcome === 'published'),
    speechTimeoutBeforeDispatch: count(model, e => e.taskKind === 'speech' && e.attempts === 0 && e.modelOutcome === 'timeout'),
    events: audit.length, route: breakdown(audit, 'route', ['model', 'shortcut', 'fallback']),
    model: breakdown(model, 'modelOutcome', ['ok', 'silent', 'skip', 'timeout', 'aborted', 'error']),
    acceptance: breakdown(audit, 'acceptedOutcome', ['accepted', 'rejected', 'skipped']),
    publication: breakdown(audit, 'publishedOutcome', ['published', 'dropped', 'not_applicable']),
    reasons: breakdown(audit, 'cancelReason', ['phase_changed', 'deadline_exceeded', 'human_interrupt',
      'cursor_passed', 'prefetch_superseded', 'budget_denied', 'disposed']),
    withAlerts: count(model, a => a.riskAlerts?.length), fastDespiteAlerts: count(model, a => a.riskAlerts?.length && a.fastPath),
    latencyMs: distribution(model.map(a => a.latencyMs)),
  };
}

function ballotSummary(rounds) {
  const model = rounds.flatMap(r => r.rows).filter(r => typeof r.raised === 'boolean');
  const cast = rounds.flatMap(r => r.cast);
  const peerHands = cast.filter(c => !c.nominator);
  return {
    rounds: rounds.length, passed: count(rounds, r => r.passed), ties: count(rounds, r => r.tie),
    single: count(rounds, r => r.votes === 1), modelYes: fraction(model, r => r.raised),
    hands: cast.length, missingHands: sum(rounds, r => r.unaccountedHands),
    handSources: breakdown(cast, 'route', ['model', 'shortcut', 'inferredShortcut', 'fallback', 'human', 'unknown']),
    shortcutNominator: count(cast, r => r.nominator && ['shortcut', 'inferredShortcut'].includes(r.route)),
    peerSupport: peerHands.length,
    evilNominatingEvil: count(rounds, r => r.nominatorAlignment === 'evil' && r.nomineeAlignment === 'evil'),
    unknownNominations: count(rounds, r => !r.nomineeAlignment || !r.nominatorAlignment),
    evilPeerHandsForEvil: sum(rounds.filter(r => r.nomineeAlignment === 'evil'),
      r => count(r.cast, hand => hand.alignment === 'evil' && !hand.nominator && hand.seat !== r.nominee)),
  };
}

function position(rows) {
  const known = rows.filter(r => r.timeout !== null);
  return {
    modelSeats: rows.length, prefetched: count(rows, r => r.prefetched),
    beforeSendMisses: count(rows, r => r.beforeSendMiss),
    deadline: fraction(known, r => r.deadline), cursorPassed: fraction(known, r => r.cursorPassed),
    timeout: fraction(known, r => r.timeout), modelNotPublished: fraction(known, r => r.modelMiss),
    transportFailure: fraction(rows.filter(r => r.transportFailure !== null), r => r.transportFailure),
  };
}

function risks(games) {
  const ties = [], twins = [], empty = [], missingDefense = [];
  for (const g of games) {
    for (const r of g.rounds) {
      const ref = { game: g.id, day: r.day, nominator: r.nominator, nominee: r.nominee };
      if (r.nomineeAI && !r.defended) missingDefense.push(ref);
      if (r.before === 'afterTie') {
        const known = r.tieInputs.filter(v => v !== null);
        ties.push({ ...ref, expectedLead: r.expectedLead, observed: known.length,
          missing: r.tieInputs.length - known.length, incorrect: known.length ? known.includes(true) : null });
      }
      if (r.twinExecution || r.twinRisk || r.knownTwin) {
        const hands = r.cast.filter(c => c.route !== 'human' && c.alignment === 'good');
        twins.push({ ...ref, confirmed: r.twinExecution || r.knownTwin, execution: r.twinExecution,
          visibleAlert: g.audited ? r.twinRisk : null, alignmentEvidence: g.evidence,
          goodSupport: hands.map(c => ({ seat: c.seat, route: c.route })), unknownHands: count(r.cast, c => !c.alignment) });
      }
    }
    for (const r of g.days) if (r.empty) empty.push({ game: g.id, ...r });
  }
  const confirmedTwin = twins.filter(t => t.confirmed);
  const days = games.flatMap(g => g.days);
  const observed = days.filter(r => r.singleTimeout !== null);
  return {
    // Neither a vote nor a risk flag establishes the voter's intent.
    blindTwinVotes: null, twinExecutions: count(games, g => g.goodTwinExecuted),
    twinExposure: confirmedTwin.length,
    twinSupportForReview: sum(confirmedTwin, t => t.goodSupport.length),
    twinRounds: twins, tieRounds: ties, emptyDays: empty, missingDefense,
    tieErrors: fraction(ties.filter(r => r.incorrect !== null), r => r.incorrect),
    uniqueTimeout: { ...fraction(observed, r => r.singleTimeout), missing: days.length - observed.length },
    uniqueTimeoutProxy: fraction(empty, r => r.nearDeadline),
  };
}

function summarize(games) {
  const calls = games.flatMap(g => g.calls);
  const audit = games.flatMap(g => g.audit);
  const rounds = games.flatMap(g => g.rounds);
  const ballots = rounds.flatMap(r => r.rows);
  const attempts = calls.filter(proactive);
  const voluntary = audit.filter(a => proactive(a) && a.route === 'model' && a.attempts > 0);
  const after = rounds.filter(r => r.before === 'onBlock' && r.votes === 1);
  const chars = c => Number.isFinite(c.systemChars) && Number.isFinite(c.userChars) ? c.systemChars + c.userChars : c.inputChars;
  const groups = ['speech', 'vote', 'nominate', 'action'];
  return {
    samples: games.length, completed: count(games, g => g.completed), audited: count(games, g => g.audited),
    defense: fraction(rounds.filter(r => r.nomineeAI), r => r.defended),
    positions: {
      first: position(ballots.filter(r => r.position === 1)), second: position(ballots.filter(r => r.position === 2)),
      later: position(ballots.filter(r => r.position >= 3)), unknown: count(ballots, r => r.position === null),
      unlinkedCalls: sum(games, g => g.unlinkedVotes),
    },
    nominations: sum(games, g => g.nominations),
    phaseBOneVotePerGame: rate(after.length, games.length),
    phaseBAIOneVotePerGame: rate(count(after, r => r.nominatorAI), games.length),
    rounds: Object.fromEntries(['beforeFirst', 'onBlock', 'afterTie'].map(key => [key, ballotSummary(rounds.filter(r => r.before === key))])),
    nominationPhaseCanceled: fraction(voluntary.filter(duringNominations), a => a.cancelReason === 'phase_changed'),
    nominationPhaseFailureProxy: fraction(attempts.filter(duringNominations), failed),
    proactiveSilence: fraction(voluntary.filter(a => ['ok', 'silent'].includes(a.modelOutcome)), a => a.modelOutcome === 'silent'),
    proactiveSilenceHTTP: fraction(attempts.filter(c => !failed(c)), c => c.output?.answer?.silent === true),
    focusedGames: fraction(games.filter(g => g.peak), g => g.peak.value >= .5),
    prefix4: largest(games.map(g => g.prefix4).filter(Number.isFinite)),
    prefix6: largest(games.map(g => g.prefix6).filter(Number.isFinite)),
    prompts: { all: distribution(calls.map(chars)), ...Object.fromEntries(groups.map(key =>
      [key, distribution(calls.filter(c => taskGroup(c) === key).map(chars))])) },
    cache: cache(games.flatMap(g => g.usageRecords)),
    audit: audit.length ? stages(audit) : null,
    humanVotes: fraction(games.flatMap(g => g.humanVotes), v => v.submitted),
    risk: risks(games),
  };
}

export function measure(raw) {
  const games = raw.map(observe);
  return {
    aggregate: summarize(games),
    completedOnly: summarize(games.filter(g => g.completed)),
    games: games.map(g => ({
      id: g.id, script: g.script, seats: g.seats, humanSeat: g.humanSeat, complete: g.completed,
      state: { evidence: g.evidence, alignmentChanges: g.changes, revivals: g.revivals, deadPublic: rate(g.dead, g.public) },
      publicPeak: g.peak, eligibleDays: g.eligibleDays, direct: g.private, evil: g.evil,
      ...summarize([g]),
    })),
  };
}
