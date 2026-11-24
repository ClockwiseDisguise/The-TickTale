import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { collectQuality } from './fixture.js';

export async function runCli(args: string[]) {
  const { values } = parseArgs({ args, options: { out: { type: 'string' }, holdout: { type: 'boolean' } } });
  if (!values.out) throw Error('Required: --out FILE [--holdout]');
  const report = await collectQuality(values.holdout ? 'holdout' : 'cases');
  await writeFile(resolve(values.out), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runCli(process.argv.slice(2));
}
