// Test-only frozen verifier from 2b29278^; installed in the simulated previous release.
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { access, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const sha = data => createHash('sha256').update(data).digest('hex');
async function fileHash(path) {
  const result = createHash('sha256');
  for await (const bytes of createReadStream(path)) result.update(bytes);
  return result.digest('hex');
}
async function digestTree(root, exclude) {
  const hash = createHash('sha256');
  async function visit(dir, relative) {
    const files = await readdir(dir, { withFileTypes: true });
    for (const file of files.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      const name = relative ? relative + '/' + file.name : file.name;
      if (name === exclude) continue;
      const path = join(dir, file.name);
      if (file.isDirectory()) await visit(path, name);
      else if (file.isFile()) hash.update(JSON.stringify([name, await fileHash(path)]) + '\n');
      else throw new Error('Unexpected non-regular release file: ' + name);
    }
  }
  await visit(root, '');
  return hash.digest('hex');
}
const manifestHash = async file => sha(JSON.stringify(JSON.parse(await readFile(file, 'utf8'))));
async function describe(root, revision, web) {
  if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error('Expected full git revision');
  await access(join(web, 'index.html'));
  const sources = [];
  for (const file of ['package.json', 'pnpm-lock.yaml', 'apps/server/package.json'])
    sources.push([file, await fileHash(join(root, file))]);
  for (const path of ['apps/server/src', 'packages/persistence/migrations'])
    sources.push([path, await digestTree(join(root, path))]);
  const packages = await readdir(join(root, 'packages'), { withFileTypes: true });
  for (const pkg of packages.filter(row => row.isDirectory()).map(row => row.name).sort()) {
    const manifest = 'packages/' + pkg + '/package.json';
    sources.push([manifest, await fileHash(join(root, manifest))]);
    const path = 'packages/' + pkg + '/src';
    sources.push([path, await digestTree(join(root, path))]);
  }
  const playerDir = existsSync(join(root, 'apps/server/src/application/ai-player'))
    ? 'apps/server/src/application/ai-player' : 'apps/server/src/ai-player';
  return { revision, serverSha256: sha(JSON.stringify(sources)), webSha256: await digestTree(web, 'release.json'),
    knowledgeSha256: await manifestHash(join(root, 'packages/characters/src/knowledge/manifest.json')),
    presetsSha256: await manifestHash(join(root, playerDir, 'presets/manifest.json')) };
}
export async function stampRelease(root, revision) {
  const web = join(root, 'apps/web/dist'), result = await describe(root, revision, web);
  const text = JSON.stringify(result) + '\n';
  await writeFile(join(root, 'apps/server/release.json'), text);
  await writeFile(join(web, 'release.json'), text);
  return result;
}
export async function verifyRelease(root, revision, web = join(root, 'apps/web/dist')) {
  const expected = await describe(root, revision, web);
  for (const file of [join(root, 'apps/server/release.json'), join(web, 'release.json')]) {
    const observed = JSON.parse(await readFile(file, 'utf8'));
    if (!isDeepStrictEqual(expected, observed)) throw new Error('Release mismatch: ' + file);
  }
  return expected;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [action, revision, ...args] = process.argv.slice(2);
  if (args.length > (action === 'verify' ? 1 : 0)) throw new Error('Unexpected release arguments');
  const [web] = args;
  const root = fileURLToPath(new URL('../', import.meta.url));
  if (!['stamp', 'verify'].includes(action)) throw new Error('Usage: node scripts/ai-release.mjs stamp|verify <revision> [web-dist]');
  console.log(JSON.stringify(await (action === 'stamp' ? stampRelease(root, revision) : verifyRelease(root, revision, web))));
}
