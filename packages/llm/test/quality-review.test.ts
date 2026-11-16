import { describe, expect, it } from 'vitest';
import { corpusDigest, summarizeReview } from './quality/review.mjs';

const corpus = {version: 1, cases: [{id: 'normal', split: 'development', evidenceSeqs: [1]},
  {id: 'poisoned', split: 'holdout', evidenceSeqs: [2]}]};
const review = () => ({caseVersion: 1, samplesPerCase: 1,
  baseline: {model: 'test', temperature: 0.7, promptVersion: 2},
  candidate: {model: 'test', temperature: 0.7, promptVersion: 3},
  records: ['baseline', 'candidate'].flatMap(variant => corpus.cases.map(row => ({variant, caseId: row.id,
    sample: 1, answer: false, scores: {continuity: 2, plausibility: 2, balance: 2}, hardErrors: [],
    evidenceSeqs: row.evidenceSeqs, comment: 'Reason references the supplied evidence.'})))});

describe('offline storyteller content review', () => {
  it('requires paired complete reviews including held-out cases', () => {
    expect(summarizeReview(corpus, review())).toMatchObject({ready: true, reasons: []});
    const incomplete = review();
    incomplete.records.pop();
    expect(summarizeReview(corpus, incomplete).ready).toBe(false);
  });
  it('rejects hard errors, zero scores and regressions in any content dimension', () => {
    const degraded = review();
    degraded.records[2]!.scores.continuity = 1;
    expect(summarizeReview(corpus, degraded).reasons).toContain('normal: continuity regressed');
    degraded.records[2]!.scores.continuity = 0;
    degraded.records[2]!.hardErrors.push('illegal target' as never);
    expect(summarizeReview(corpus, degraded).reasons).toEqual(expect.arrayContaining([
      'normal: candidate has hard errors', 'normal: candidate has a zero score']));
  });
  it('rejects mismatched model settings and evidence invented by a reviewer', () => {
    const invalid = review();
    invalid.candidate.model = 'different';
    invalid.records[2]!.evidenceSeqs = [99];
    expect(summarizeReview(corpus, invalid).reasons).toEqual(expect.arrayContaining([
      'model settings differ', 'normal: unknown evidence source']));
  });
});

it('accepts structurally equal answers regardless of JSON object key order', () => {
  const orderedCorpus = { version: 1, cases: [{ id: 'registration', split: 'holdout', evidenceSeqs: [1],
    acceptableAnswers: [{ role: 'imp', team: 'demon' }] }] };
  const input = { ...review(), records: ['baseline', 'candidate'].map(variant => ({ variant, caseId: 'registration',
    sample: 1, answer: { team: 'demon', role: 'imp' }, scores: { continuity: 2, plausibility: 2, balance: 2 },
    hardErrors: [], evidenceSeqs: [1], comment: 'The allowed registration matches.' })) };
  expect(summarizeReview(orderedCorpus, input)).toMatchObject({ ready: true, reasons: [] });
});

it.each([
  { model: undefined }, { model: '' }, { model: '   ' },
  { temperature: undefined }, { temperature: -0.1 }, { temperature: 2.1 }, { temperature: Number.NaN },
  { promptVersion: undefined }, { promptVersion: 0 }, { promptVersion: 1.5 }, { promptVersion: Number.MAX_SAFE_INTEGER + 1 },
])('rejects incomplete or invalid settings even when both variants share them (%j)', overrides => {
  const input = review();
  const invalid = { ...input, baseline: { ...input.baseline, ...overrides }, candidate: { ...input.candidate, ...overrides } };
  expect(summarizeReview(corpus, invalid).ready).toBe(false);
});

it('requires metadata for each variant and matching temperatures', () => {
  const input = review();
  expect(summarizeReview(corpus, { ...input, baseline: undefined, candidate: undefined }).ready).toBe(false);
  expect(summarizeReview(corpus, { ...input, candidate: { ...input.candidate, temperature: 0.2 } }).reasons)
    .toContain('model settings differ');
  expect(summarizeReview(corpus, { ...input, candidate: { ...input.candidate, promptVersion: undefined } }).ready).toBe(false);
});

it('can approve an improvement over a recorded illegal baseline answer', () => {
  const oneCase = { version: 1, cases: [{ id: 'normal', split: 'holdout', evidenceSeqs: [1], acceptableAnswers: [false] }] };
  const input = { ...review(), records: [
    { ...review().records[0]!, answer: 'invalid', scores: { continuity: 0, plausibility: 0, balance: 0 }, hardErrors: ['invalid-answer'] },
    review().records[2]!,
  ] };
  expect(summarizeReview(oneCase, input)).toMatchObject({ ready: true, reasons: [] });
  input.records[0]!.hardErrors = [];
  expect(summarizeReview(oneCase, input).ready).toBe(false);
});

it('rejects a failed candidate even if its rating was filled as successful', () => {
  const input = review();
  const records = input.records.map(row => row.variant === 'candidate' ? { ...row, outcome: 'failed' } : row);
  expect(summarizeReview(corpus, { ...input, records }).ready).toBe(false);
});

it('reports malformed rating records without throwing', () => {
  const input = review();
  expect(summarizeReview(corpus, { ...input, records: {} }).ready).toBe(false);
  expect(summarizeReview(corpus, { ...input, records: [null] }).ready).toBe(false);
  expect(summarizeReview(corpus, { ...input, records: input.records.map(row => ({ ...row, evidenceSeqs: {} })) }).ready).toBe(false);
});

it('requires results to match the exact corpus when a digest is supplied', () => {
  const input = { ...review(), corpusSha256: 'original' };
  expect(summarizeReview(corpus, input, { corpusSha256: 'changed' }).ready).toBe(false);
  expect(summarizeReview(corpus, input, { corpusSha256: 'original' }).ready).toBe(true);
});

it('uses the same corpus digest across repository line endings and formatting', () => {
  const compact = '{"version":1,"cases":[{"id":"a"}]}';
  const windows = '{\r\n  "version": 1,\r\n  "cases": [{"id": "a"}]\r\n}';
  expect(corpusDigest(compact)).toBe(corpusDigest(windows));
  expect(corpusDigest(compact)).not.toBe(corpusDigest('{"version":1,"cases":[{"id":"b"}]}'));
});

it('requires identical thinking modes for the paired model comparison', () => {
  const input = review();
  expect(summarizeReview(corpus, { ...input, baseline: { ...input.baseline, thinking: 'enabled' },
    candidate: { ...input.candidate, thinking: 'disabled' } }).ready).toBe(false);
  expect(summarizeReview(corpus, { ...input, baseline: { ...input.baseline, thinking: 'disabled' },
    candidate: { ...input.candidate, thinking: 'disabled' } }).ready).toBe(true);
  expect(summarizeReview(corpus, { ...input, baseline: { ...input.baseline, thinking: 'unsupported' },
    candidate: { ...input.candidate, thinking: 'unsupported' } }).ready).toBe(false);
});
