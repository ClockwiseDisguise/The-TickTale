import { readFileSync } from 'node:fs';
import { runFiveSeat, type QualityCall } from '../../../../apps/server/test/support/room-ai-quality-fixture.js';
import type { PlayerTask } from '../../src/player/types.js';

export type Corpus = 'cases' | 'holdout';
interface QualityCase {
  readonly id: string;
  readonly day: number;
  readonly seat: number;
  readonly task: PlayerTask['kind'];
  readonly channel?: 'public' | 'direct';
  readonly review: string;
}

function loadCases(corpus: Corpus): readonly QualityCase[] {
  return (JSON.parse(readFileSync(new URL('./' + corpus + '.json', import.meta.url), 'utf8')) as { cases: QualityCase[] }).cases;
}

function matches(item: QualityCase, { input }: QualityCall) {
  return input.self.day === item.day && input.self.seat === item.seat && input.task.kind === item.task
    && (!item.channel || (input.task.kind === 'speech' && input.task.channel === item.channel));
}

/** Reviewer notes stay outside the live request recorded by the bound fixture. */
export async function collectQuality(corpus: Corpus = 'cases') {
  const report = await runFiveSeat();
  const cases = loadCases(corpus).map(item => {
    const call = report.calls.find(candidate => matches(item, candidate));
    if (!call) throw Error('The current room did not produce quality case ' + item.id);
    return { id: item.id, review: item.review, call };
  });
  return { playerProtocol: report.playerProtocol, promptVersion: report.promptVersion, cardVersion: report.cardVersion,
    rulesVersion: report.rulesVersion, playerBundleSha256: report.playerBundleSha256, promptDigest: report.promptDigest,
    contentDigest: report.contentDigest, rulesDigest: report.rulesDigest, mode: 'scripted', corpus,
    totalRequests: report.summary.requests, verdict: report.verdict, cases };
}
