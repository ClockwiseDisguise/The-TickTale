import { mkdir, open } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { runQualityGame } from '../apps/server/test/support/quality-full-game.ts';
import { summarizeFullGame } from './summarize-full-game.mjs';

const { values } = parseArgs({ options: { live: { type: 'boolean', default: false }, output: { type: 'string' } } });
const path = resolve(values.output ?? ('.data/ai-stability-cache-261202/' + (values.live ? 'live' : 'dry') + '.json'));
await mkdir(dirname(path), { recursive: true });
const artifact = await open(path, 'wx', 0o600);
let apiKey;
try {
  let live;
  if (values.live) {
    const baseUrl = process.env.TICKTALE_QUALITY_BASE_URL?.trim();
    const model = process.env.TICKTALE_QUALITY_MODEL?.trim();
    apiKey = process.env.TICKTALE_QUALITY_API_KEY?.trim();
    if (!baseUrl || !model || !apiKey) throw Error('Missing quality environment');
    const endpoint = new URL(baseUrl);
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
      throw Error('Invalid quality endpoint');
    }
    console.log(JSON.stringify({ mode: 'live', host: endpoint.hostname, model }));
    live = { baseUrl, model, apiKey, fetch: (url, init) => {
      if (new URL(url).origin !== endpoint.origin) throw Error('Unexpected provider origin');
      return fetch(url, { ...init, redirect: 'error' });
    } };
  }
  const report = await runQualityGame({ live, progress: console.log });
  await artifact.writeFile(JSON.stringify({ ...report, statistics: summarizeFullGame(report) }, (_, value) => apiKey && typeof value === 'string'
    ? value.replaceAll(apiKey, '[redacted]') : value, 2) + '\n');
  console.log(JSON.stringify({ mode: report.mode, reason: report.reason, verdict: report.verdict, day: report.day,
    transmissions: report.transmissions, elapsedMs: report.elapsedMs, artifact: path }));
  process.exitCode = report.reason === 'outcome' ? 0 : 1;
} catch (error) {
  const message = values.live ? 'Live runner failed before producing a report' : String(error);
  await artifact.writeFile(JSON.stringify({ status: 'failed', message }) + '\n');
  console.error(message);
  process.exitCode = 1;
} finally {
  await artifact.close();
}
