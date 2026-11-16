import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';

const DIMENSIONS = ['continuity', 'plausibility', 'balance'];

export function corpusDigest(text) {
  return createHash('sha256').update(JSON.stringify(JSON.parse(text))).digest('hex');
}

/** Summarize human content ratings. Runtime game decisions never import this module. */
export function summarizeReview(corpus, review, options = {}) {
  const reasons = [];
  if (!corpus || !Array.isArray(corpus.cases) || !review || typeof review !== 'object') {
    return { ready: false, reasons: ['invalid corpus or review'], cases: [] };
  }
  if (options.corpusSha256 && review.corpusSha256 !== options.corpusSha256) reasons.push('corpus digest differs');
  if (review.caseVersion !== corpus.version) reasons.push('case version differs');
  if (!Number.isSafeInteger(review.samplesPerCase) || review.samplesPerCase < 1) {
    return {ready: false, reasons: [...reasons, 'invalid samples per case'], cases: []};
  }
  for (const variant of ['baseline', 'candidate']) {
    const settings = review[variant];
    if (typeof settings?.model !== 'string' || settings.model.trim().length === 0) reasons.push(variant + ': invalid model');
    if (!Number.isFinite(settings?.temperature) || settings.temperature < 0 || settings.temperature > 2) {
      reasons.push(variant + ': invalid temperature');
    }
    if (!Number.isSafeInteger(settings?.promptVersion) || settings.promptVersion < 1) reasons.push(variant + ': invalid prompt version');
    if (settings?.thinking !== undefined && !['enabled', 'disabled', 'provider-default'].includes(settings.thinking)) {
      reasons.push(variant + ': invalid thinking mode');
    }
  }
  if (review.baseline?.model !== review.candidate?.model
    || review.baseline?.temperature !== review.candidate?.temperature
    || (review.baseline?.thinking ?? 'provider-default') !== (review.candidate?.thinking ?? 'provider-default')) {
    reasons.push('model settings differ');
  }
  if (!corpus.cases.some(row => row.split === 'holdout')) reasons.push('missing held-out cases');
  const knownCases = new Set(corpus.cases.map(row => row.id));
  if (!Array.isArray(review.records)) return { ready: false, reasons: [...reasons, 'invalid records'], cases: [] };
  const records = review.records.filter(record => {
    if (record && typeof record === 'object' && !Array.isArray(record)) return true;
    reasons.push('invalid rating record');
    return false;
  });
  for (const record of records) {
    if (!knownCases.has(record.caseId)) reasons.push('unknown case: ' + record.caseId);
    if (!['baseline', 'candidate'].includes(record.variant)) reasons.push('unknown variant');
  }
  const cases = [];
  for (const item of corpus.cases) {
    const groups = {};
    for (const variant of ['baseline', 'candidate']) {
      const selected = records.filter(row => row.caseId === item.id && row.variant === variant);
      const expectedSamples = Array.from({length: review.samplesPerCase}, (_, index) => index + 1);
      if (selected.length !== expectedSamples.length || expectedSamples.some(sample =>
        selected.filter(row => row.sample === sample).length !== 1)) reasons.push(item.id + ': incomplete ' + variant);
      for (const row of selected) {
        if (DIMENSIONS.some(key => ![0, 1, 2].includes(row.scores?.[key]))) reasons.push(item.id + ': invalid score');
        if (!Array.isArray(row.hardErrors) || !Array.isArray(row.evidenceSeqs)
          || typeof row.comment !== 'string' || row.comment.trim().length === 0
          || !Object.hasOwn(row, 'answer')) reasons.push(item.id + ': incomplete rating');
        if (Array.isArray(row.evidenceSeqs) && row.evidenceSeqs.some(seq => !item.evidenceSeqs.includes(seq))) reasons.push(item.id + ': unknown evidence source');
        const hasHardErrors = Array.isArray(row.hardErrors) && row.hardErrors.length > 0;
        if (item.acceptableAnswers && !item.acceptableAnswers.some(answer => isDeepStrictEqual(answer, row.answer))
          && (variant === 'candidate' || !hasHardErrors)) {
          reasons.push(item.id + ': answer violates the case contract');
        }
        if (variant === 'candidate' && row.outcome !== undefined && row.outcome !== 'success') {
          reasons.push(item.id + ': candidate request failed');
        }
        if (variant === 'candidate' && row.hardErrors?.length) reasons.push(item.id + ': candidate has hard errors');
        if (variant === 'candidate' && DIMENSIONS.some(key => row.scores?.[key] === 0)) reasons.push(item.id + ': candidate has a zero score');
      }
      groups[variant] = Object.fromEntries(DIMENSIONS.map(key => [key,
        selected.reduce((sum, row) => sum + (row.scores?.[key] ?? 0), 0) / Math.max(1, selected.length)]));
    }
    for (const key of DIMENSIONS) {
      if (groups.candidate[key] < groups.baseline[key]) reasons.push(item.id + ': ' + key + ' regressed');
    }
    cases.push({id: item.id, split: item.split, ...groups});
  }
  return {ready: reasons.length === 0, reasons: [...new Set(reasons)], cases};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const corpusText = readFileSync(new URL('./cases.json', import.meta.url), 'utf8');
    const corpus = JSON.parse(corpusText);
    const corpusSha256 = corpusDigest(corpusText);
    const input = process.argv[2];
    if (!input) throw new Error('Usage: node review.mjs --template | review.json');
    if (input === '--template') {
      const template = {caseVersion: corpus.version, corpusSha256, samplesPerCase: 1,
        baseline: {model: '', temperature: 0.7, promptVersion: null},
        candidate: {model: '', temperature: 0.7, promptVersion: null},
        records: ['baseline', 'candidate'].flatMap(variant => corpus.cases.map(item => ({variant,
          caseId: item.id, sample: 1, answer: null, scores: {continuity: null, plausibility: null, balance: null},
          hardErrors: [], evidenceSeqs: [], comment: ''})))};
      process.stdout.write(JSON.stringify(template, null, 2) + '\n');
      process.exit(0);
    }
    const review = JSON.parse(readFileSync(resolve(input), 'utf8'));
    const report = summarizeReview(corpus, review, { corpusSha256 });
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    process.exitCode = report.ready ? 0 : 1;
  } catch (error) {
    process.stderr.write(String(error) + '\n');
    process.exitCode = 1;
  }
}
