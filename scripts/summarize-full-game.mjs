const percent = (numerator, denominator) => denominator ? Number((100 * numerator / denominator).toFixed(2)) : null;
const isChat = task => task.endsWith('-chat');

export function summarizeFullGame(report) {
  const { attempts, metrics, windows } = report;
  const usage = { reported: 0, unknown: 0, input: 0, output: 0, cacheReported: 0, eligibleInput: 0, cached: 0, hitPercent: null };
  const byDay = {};
  const logical = new Map();
  const settings = {};
  const recovery = {};
  const executions = {};
  const count = (map, key) => { map[key] = (map[key] ?? 0) + 1; };
  const day = value => byDay[value] ??= { tracedAttempts: 0, logicalWithTrace: 0, acceptedOrSilent: 0, successPercent: null, zeroHttpSpeechTimeouts: 0 };
  for (const row of attempts) {
    if (row.usage) {
      usage.reported++;
      usage.input += row.usage.inputTokens;
      usage.output += row.usage.outputTokens;
      if (row.usage.cachedInputTokens !== undefined) {
        usage.cacheReported++;
        usage.cached += row.usage.cachedInputTokens;
        usage.eligibleInput += row.usage.inputTokens;
      }
    } else usage.unknown++;
    day(row.day).tracedAttempts++;
    const id = JSON.stringify([row.actorKind, row.seat, row.requestId]);
    const record = logical.get(id) ?? { day: row.day, accepted: false };
    if (['accepted', 'silent'].includes(row.execution)) record.accepted = true;
    logical.set(id, record);
    count(executions, row.execution);
    count(settings, [row.task, row.thinking ?? 'omitted', row.effort ?? 'omitted', row.maxTokens].join('/'));
    for (const fix of row.recovery) count(recovery, fix);
  }
  usage.hitPercent = percent(usage.cached, usage.eligibleInput);
  for (const record of logical.values()) {
    const totals = day(record.day);
    totals.logicalWithTrace++;
    if (record.accepted) totals.acceptedOrSilent++;
    totals.successPercent = percent(totals.acceptedOrSilent, totals.logicalWithTrace);
  }
  for (const row of metrics) {
    if (isChat(row.requestTask) && row.requests === 0 && row.outcome === 'timeout') day(row.day).zeroHttpSpeechTimeouts++;
  }
  const nominations = new Map();
  let unknownNominationAnswers = 0;
  for (const row of report.nominations ?? []) {
    let answer;
    try { answer = JSON.parse(row.answerText)?.answer; } catch {}
    if (!answer || !['skip', 'nominate'].includes(answer.kind)) { unknownNominationAnswers++; continue; }
    if (answer.kind === 'nominate' && !row.candidates.includes(answer.targetSeat)) {
      countInvalid(row.requestId);
    }
  }
  function countInvalid(id) { nominations.set(id, 1 + (nominations.get(id) ?? 0)); }
  const sentSpeech = windows.filter(row => isChat(row.task) && Number.isFinite(row.remainingMs));
  const shortIds = new Set(sentSpeech.filter(row => row.remainingMs < 10_000).map(row => row.requestId));
  return { mode: report.mode, reason: report.reason, verdict: report.verdict, day: report.day,
    settings: report.settings, model: report.model, elapsedMs: report.elapsedMs,
    transmissions: report.transmissions, deniedByRunner: report.deniedTransmissions, tracedAttempts: attempts.length,
    usage, byDay, executions, wireControls: settings, recovery,
    recoveredAttempts: attempts.filter(row => row.recovery.length).length,
    chatRepairs: attempts.filter(row => isChat(row.task) && row.kind === 'repair').length,
    actionRepairs: attempts.filter(row => !isChat(row.task) && row.actorKind === 'player' && row.kind === 'repair').length,
    fallbacks: attempts.filter(row => row.kind === 'fallback').length,
    nominationAttempts: report.nominations?.length ?? 0, invalidNominationAttempts: [...nominations.values()].reduce((a,b) => a+b, 0),
    repeatedInvalidNominationRequests: [...nominations.values()].filter(n => n > 1).length, unknownNominationAnswers,
    abilityTimeoutOrExpiry: attempts.filter(row => row.task === 'ability' && (row.errorCode === 'timeout' || row.execution === 'expired')).length,
    speechWithMeasuredWindow: sentSpeech.length, speechSentBelow10s: sentSpeech.filter(row => row.remainingMs < 10_000).length,
    expiredSpeechBelow10s: attempts.filter(row => isChat(row.task) && shortIds.has(row.requestId) && row.execution === 'expired').length,
    publicBubbles: report.publicSpeech.length };
}
