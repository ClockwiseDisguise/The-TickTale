const byTime = (a, b) => a.atMs - b.atMs;
const published = a => a.publishedOutcome === 'published' && a.acceptedOutcome === 'accepted';
export const timedOut = a => a.modelOutcome === 'timeout' || a.cancelReason === 'deadline_exceeded';
const isVote = row => row.taskKind === 'vote';
const matches = (row, vote) => row.day === vote.day && row.nominator === vote.seat && row.nominee === vote.target;
const inRound = (call, nom, vote) => call.day === vote.day && call.atMs >= nom.atMs && call.atMs <= vote.atMs;
const isTie = vote => vote.result === '平票';
const passed = vote => vote.result === '通过';

// Timeline times are offsets. Never compare them to wall-clock audit.startedAt or project trueRoles backwards.
export function replay(game, timeline) {
  const rows = new Map();
  const changes = [];
  const history = game.roleHistory ?? [];
  const evidence = history.length ? 'snapshot' : 'perceived';
  const readings = history.length
    ? history.flatMap(h => (h.players ?? [h]).map(p => ({ ...p, atMs: h.atMs })))
    : game.playerCalls;
  const changesAt = (game.roleEvents ?? []).flatMap(e => {
    if (e.type === 'alignment.changed') return [{ ...e, alignment: e.after }];
    if (e.type === 'identity.changed') return [{ ...e, role: e.after }];
    return e.type === 'life.changed' ? [e] : [];
  });
  // An announced death may differ from actual life (e.g. Zombuul). A truth stream wins when available.
  const life = changesAt.some(e => e.type === 'life.changed') ? [] :
    timeline.filter(e => e.kind === 'death' || e.kind === 'revive');
  const observations = [...readings, ...life, ...changesAt].sort(byTime);
  for (const e of observations) {
    if (!Number.isInteger(e.seat)) continue;
    const states = rows.get(e.seat) ?? [];
    const prev = states.at(-1) ?? { alive: true };
    const alive = e.kind === 'death' ? false : e.kind === 'revive' ? true : e.alive ?? prev.alive;
    const alignment = ['good', 'evil'].includes(e.alignment) ? e.alignment : prev.alignment;
    if (prev.alignment && prev.alignment !== alignment) {
      changes.push({ seat: e.seat, atMs: e.atMs, from: prev.alignment, to: alignment });
    }
    states.push({ atMs: e.atMs, alignment, alive, role: e.role ?? prev.role });
    rows.set(e.seat, states);
  }
  const at = (seat, time) => rows.get(seat)?.findLast(row => row.atMs <= time) ?? { alive: true };
  return { at, evidence, changes };
}

function votePosition(vote, seat, start, audit, game) {
  const index = start?.order?.indexOf(seat) ?? audit.find(a => Number.isInteger(a.orderIndex))?.orderIndex;
  if (Number.isInteger(index)) return index >= 0 ? index + 1 : null;
  // Only the 12/25 archives require this reconstruction. New runs must supply actual order.
  if (Array.isArray(game.audit)) return null;
  const n = game.plan.seatCount;
  return ((seat - vote.target - 1 + n) % n) + 1;
}

function ballotRows(game, nom, vote) {
  const start = game.voteStarts?.find(s => matches(s, vote));
  const events = (game.audit ?? []).filter(a => isVote(a) && matches(a, vote));
  const ids = new Set(events.map(a => a.requestId).filter(Boolean));
  const calls = game.playerCalls.filter(c => isVote(c) && (ids.has(c.requestId) ||
    (c.task?.nominee != null ? matches({ ...c.task, day: c.day }, vote) : inRound(c, nom, vote))));
  const rows = [];
  const seats = new Set([...calls, ...events].map(c => c.seat));
  for (const seat of seats) {
    const requests = calls.filter(c => c.seat === seat);
    const audit = events.filter(a => a.seat === seat && a.route === 'model' &&
      (a.attempts > 0 || a.modelOutcome === 'error' || a.cancelReason === 'cursor_passed' || timedOut(a)));
    if (!requests.length && !audit.length) continue;
    const success = audit.findLast(published);
    const recovered = events.some(a => a.seat === seat && published(a));
    const deadline = !recovered && audit.some(timedOut);
    const cursorPassed = !recovered && audit.some(a => a.cancelReason === 'cursor_passed');
    const answered = requests.filter(c => typeof c.output?.answer?.raised === 'boolean');
    const voteAnswer = Array.isArray(game.audit) ? success?.raised : answered.at(-1)?.output.answer.raised;
    rows.push({
      seat, position: votePosition(vote, seat, start, audit, game), prefetched: audit.some(a => a.prefetched),
      beforeSendMiss: (deadline || cursorPassed) && !requests.length && !audit.some(a => a.attempts > 0),
      // One seat/round is a single chance, even after stale prefetch and a later retry.
      timeout: audit.length ? deadline || cursorPassed : null, deadline, cursorPassed,
      modelMiss: audit.length ? !success : null,
      raised: voteAnswer, requests: requests.length,
      transportFailure: requests.length ? requests.every(c => c.error || c.httpStatus !== 200) : null,
    });
  }
  return { rows, events, calls };
}

function checkTieProjection(court, highest) {
  if (court?.votesNeededToLead == null || court.voteThreshold == null || !('highestVotesToBeat' in court)) return null;
  const expected = Math.max(court.voteThreshold, highest + 1);
  return court.highestVotesToBeat !== highest || court.votesNeededToLead !== expected || court.onBlock !== null;
}

// Settlement is authoritative. A submitted answer isn't evidence of an actual raised hand.
export function courts(game, timeline, state) {
  const human = game.plan.human?.seat;
  const rounds = [];
  let day, onBlock, highest;
  const lastExecution = game.verdict?.reason === 'good-twin-executed'
    ? timeline.findLast(e => e.kind === 'execution') : undefined;
  for (const vote of timeline.filter(e => e.kind === 'vote')) {
    if (vote.day !== day) {
      day = vote.day;
      onBlock = highest = null;
    }
    const nom = timeline.findLast(e => e.day === day && e.kind === 'nomination' && e.atMs <= vote.atMs
      && e.seat === vote.seat && e.target === vote.target);
    if (!nom) throw Error('Settled vote lacks its nomination');
    const before = onBlock !== null ? 'onBlock' : highest !== null ? 'afterTie' : 'beforeFirst';
    const expectedLead = Math.max(vote.threshold, (highest ?? -1) + 1);
    const open = timeline.find(e => e.kind === 'phase' && e.phase === 'day' && e.stage === 'vote' && inRound(e, nom, vote));
    const defended = timeline.some(e => e.kind === 'speech' && e.seat === vote.target && e.stage === 'debate'
      && inRound(e, nom, vote) && e.atMs <= (open?.atMs ?? vote.atMs));
    const { rows, events, calls } = ballotRows(game, nom, vote);
    const cast = (vote.voters ?? []).map(seat => {
      const accepted = events.find(a => a.seat === seat && published(a) && a.raised === true);
      const model = rows.find(row => row.seat === seat);
      const route = seat === human ? 'human' : accepted?.route ?? (Array.isArray(game.audit) ? 'unknown'
        : model?.raised === true ? 'model' : !model && seat === nom.seat ? 'inferredShortcut' : 'unknown');
      return { seat, route, nominator: seat === nom.seat, alignment: state.at(seat, vote.atMs).alignment };
    });
    const tieInputs = before === 'afterTie' ? calls.map(c => checkTieProjection(c.dayCourt, highest)) : [];
    const twinExecution = lastExecution?.day === day && lastExecution.seat === vote.target;
    const twinRisk = events.some(a => a.riskAlerts?.some(text => text.includes('双子')));
    const knownTwin = (game.twinPairs ?? []).some(pair => pair.atMs <= vote.atMs && pair.goodSeat === vote.target
      && state.at(pair.evilSeat, vote.atMs).alive && state.at(pair.evilSeat, vote.atMs).role === 'eviltwin'
      && state.at(pair.goodSeat, vote.atMs).alignment === 'good');
    const info = { day, nominator: vote.seat, nominee: vote.target };
    rounds.push({
      ...info, before, expectedLead, votes: vote.votes, passed: passed(vote), tie: isTie(vote),
      nomineeAI: vote.target !== human, nominatorAI: nom.seat !== human,
      defended, cast, rows, tieInputs, twinExecution, twinRisk, knownTwin,
      nominatorAlignment: state.at(nom.seat, nom.atMs).alignment,
      nomineeAlignment: state.at(nom.target, nom.atMs).alignment,
      unaccountedHands: Math.max(0, vote.votes - cast.length),
    });
    if (passed(vote)) {
      onBlock = vote.target;
      highest = vote.votes;
    } else if (isTie(vote)) {
      onBlock = null;
      highest = Math.max(highest ?? 0, vote.votes);
    }
  }
  return rounds;
}

export function nominationDays(game, timeline) {
  const openDays = new Set(timeline.filter(e => e.kind === 'nomination' ||
    (e.kind === 'phase' && e.phase === 'day' && e.stage === 'nominations')).map(e => e.day));
  const rows = [];
  for (const day of openDays) {
    const ended = game.status === 'completed' || timeline.some(e => e.day > day ||
      (e.day === day && e.kind === 'phase' && (e.phase === 'night' || e.stage === 'complete')));
    if (!ended) continue;
    if (timeline.some(e => e.day === day && e.kind === 'nomination')) {
      rows.push({ day, empty: false, singleTimeout: Array.isArray(game.audit) ? false : null });
      continue;
    }
    const relevant = row => row.day === day && row.taskKind === 'nominate';
    const calls = game.playerCalls.filter(relevant);
    const audited = (game.audit ?? []).filter(a => relevant(a) && a.route === 'model' && a.attempts > 0);
    const asks = new Set(calls.map(c => c.requestId)).size;
    const singleTimeout = Array.isArray(game.audit) && calls.every(c => audited.some(a => a.requestId === c.requestId))
      ? audited.length === 1 && timedOut(audited[0]) && audited[0].acceptedOutcome === 'rejected' : null;
    const window = game.plan.times?.nomination * 1000;
    const nearDeadline = asks === 1 && calls.every(c => c.error)
      && calls.at(-1).atMs + calls.at(-1).durationMs - calls[0].atMs >= window - 500;
    rows.push({ day, empty: true, asks, singleTimeout, nearDeadline });
  }
  return rows;
}
