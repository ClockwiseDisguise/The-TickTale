import { mkdir, open, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export async function saveLiveSample(reportPath, sample, secrets = []) {
  await mkdir(dirname(reportPath), { recursive: true });
  const artifact = await open(reportPath, 'wx', 0o600);
  try {
    let report;
    try {
      report = await sample();
    } catch {
      report = { mode: 'live', status: 'failed', failure: 'sample-start-failed', calls: [] };
    }
    const privateValues = secrets.filter(Boolean);
    const serialized = JSON.stringify(report, (_, value) => typeof value === 'string'
      ? privateValues.reduce((text, secret) => text.replaceAll(secret, '[redacted]'), value)
      : value, 2);
    await artifact.writeFile(serialized + '\n');
    await artifact.sync();
    return report;
  } finally {
    await artifact.close();
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    live: { type: 'boolean', default: false },
    output: { type: 'string' },
  } });
  const defaultOutput = fileURLToPath(new URL('../artifacts/five-seat', import.meta.url));
  const reportPath = resolve(values.output ?? defaultOutput, values.live ? 'current-live.json' : 'current-scripted.json');
  try {
    let report;
    if (values.live) {
      const model = process.env.TICKTALE_QUALITY_MODEL?.trim();
      const apiKey = process.env.TICKTALE_QUALITY_API_KEY?.trim();
      const baseUrl = process.env.TICKTALE_QUALITY_BASE_URL?.trim();
      if (!model || !apiKey || !baseUrl) {
        console.error('--live requires TICKTALE_QUALITY_MODEL, TICKTALE_QUALITY_API_KEY and TICKTALE_QUALITY_BASE_URL');
        return 1;
      }
      report = await saveLiveSample(reportPath, async () => {
        const { sampleFiveSeat } = await import('../apps/server/test/support/room-ai-quality-fixture.ts');
        return sampleFiveSeat({ model, credentials: { apiKey, baseUrl },
          fetch: (url, init) => globalThis.fetch(url, { ...init, redirect: 'error' }) });
      }, [apiKey, baseUrl]);
    } else {
      const { runFiveSeat } = await import('../apps/server/test/support/room-ai-quality-fixture.ts');
      report = await runFiveSeat();
      await mkdir(dirname(reportPath), { recursive: true });
      await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
    }
    console.log(JSON.stringify({ status: report.status ?? report.lifecycle, mode: report.mode, verdict: report.verdict,
      requests: report.summary?.requests ?? report.calls.length, playerBundleSha256: report.playerBundleSha256, report: reportPath }));
    return report.status === 'failed' ? 1 : 0;
  } catch (error) {
    if (values.live && error?.code === 'EEXIST') {
      console.error('A live artifact already exists. Choose a new output directory.');
    } else {
      console.error(values.live ? 'Current live room sampling failed.' : error);
    }
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
