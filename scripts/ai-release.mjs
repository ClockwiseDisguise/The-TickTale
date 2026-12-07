import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const sha = data => createHash('sha256').update(data).digest('hex');
async function fileHash(path) {
  const result = createHash('sha256');
  for await (const bytes of createReadStream(path)) result.update(bytes);
  return result.digest('hex');
}
async function digestTree(root, exclude, fileDigests) {
  const hash = createHash('sha256');
  async function visit(dir, relative) {
    const files = await readdir(dir, { withFileTypes: true });
    for (const file of files.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      const name = relative ? relative + '/' + file.name : file.name;
      if (name === exclude) continue;
      const path = join(dir, file.name);
      if (file.isDirectory()) await visit(path, name);
      else if (file.isFile()) {
        const digest = await fileHash(path);
        hash.update(JSON.stringify([name, digest]) + '\n');
        fileDigests?.set(name, digest);
      }
      else throw new Error('Unexpected non-regular release file: ' + name);
    }
  }
  await visit(root, '');
  return hash.digest('hex');
}
const manifestHash = async file => sha(JSON.stringify(JSON.parse(await readFile(file, 'utf8'))));

async function loadContentAssetPaths(root) {
  // Release verification also runs against a staged tree without workspace links.
  const contentRoot = pathToFileURL(join(root, 'packages/content') + sep);
  const pkg = JSON.parse(await readFile(new URL('package.json', contentRoot), 'utf8'));
  const entry = pkg.exports?.['./assets'];
  if (typeof entry !== 'string' || !entry.startsWith('./')) throw new Error('Missing content package asset export');
  const module = new URL(entry, contentRoot);
  if (!module.href.startsWith(contentRoot.href)) throw new Error('Content asset export escapes package');
  const { contentAssetPaths } = await import(module.href);
  return contentAssetPaths();
}

const currentProtocol = 'player-turn-v6';
const compareKeys = ([a], [b]) => a < b ? -1 : a > b ? 1 : 0;
const fingerprint = value => sha(JSON.stringify(value));
async function assetText(root, path) {
  const text = (await readFile(join(root, path), 'utf8')).replace(/\r\n?/g, '\n');
  if (!text.trim()) throw new Error('Empty release asset: ' + path);
  return text;
}

/** Independently reconstruct the loaded bundle from the specified artifact, including every referenced file. */
export async function describePlayerBundle(root) {
  const promptRoot = join(root, 'packages/llm/content/player');
  const prompt = JSON.parse(await assetText(promptRoot, 'manifest.json'));
  if (prompt.protocolVersion !== currentProtocol) throw new Error('Unsupported player protocol');
  const alignments = ['good', 'evil', 'unknown'].map(key => [key, prompt.shared.alignments[key]]);
  const speech = ['guide'].map(key => [key, prompt.speech[key]]);
  const tasks = ['choosePlayers', 'chooseRole', 'chooseAlignment', 'nominate', 'vote', 'ability', 'teamGuess', 'confirm']
    .map(key => [key, prompt.action.tasks[key]]);
  const paths = [prompt.shared.common, prompt.shared.output, prompt.shared.repair, ...alignments.map(row => row[1]),
    ...speech.map(row => row[1]), prompt.action.commonRules, ...tasks.map(row => row[1])];
  if (paths.some(path => typeof path !== 'string' || !/^[a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*)*\.md$/.test(path))
    || new Set(paths).size !== paths.length) throw new Error('Invalid player prompt paths');
  const texts = await Promise.all(paths.sort().map(async path => [path, await assetText(promptRoot, path)]));
  const promptDigest = fingerprint([currentProtocol, prompt.contentVersion, prompt.shared.common, prompt.shared.output, prompt.shared.repair,
    alignments, speech, prompt.action.commonRules, tasks, texts]);

  const content = join(root, 'packages/content');
  const manifest = JSON.parse(await assetText(content, 'manifest.json'));
  const interactionPath = 'interaction-rules/official.json';
  const interactionText = await assetText(content, interactionPath);
  const interactionRules = JSON.parse(interactionText);
  if (interactionRules.version !== manifest.interactionRules?.version || sha(interactionText) !== manifest.interactionRules?.digest) {
    throw new Error('Interaction rules version or digest mismatch');
  }
  const entries = ['manifest.json', 'knowledge/manifest.json', interactionPath];
  for (const [ids, directory, suffix] of [[manifest.roleStrategies, 'role-strategies', '.md'],
    [manifest.roleActions, 'role-actions', '.md'], [manifest.storytellerRoles, 'storyteller-roles', '.md'], [manifest.personas, 'personas', '.json']]) {
    if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length ||
      ids.some(id => typeof id !== 'string' || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(id))) throw new Error('Invalid card list: ' + directory);
    entries.push(...ids.map(id => directory + '/' + id + suffix));
  }
  const contentEntries = await Promise.all(entries.map(async path => [path, await assetText(content, path)]));
  const repository = JSON.parse(await assetText(content, 'repository/roles.json'));
  if (!Array.isArray(repository.descriptions) || !repository.articles || typeof repository.articles !== 'object'
    || Array.isArray(repository.articles)) throw new Error('Invalid repository role assets');
  contentEntries.push(['repository/role-descriptions', JSON.stringify(repository.descriptions)],
    ['repository/role-articles', JSON.stringify(repository.articles)]);
  const contentDigest = fingerprint(contentEntries.sort(compareKeys));
  const rules = JSON.parse(await assetText(content, 'knowledge/manifest.json'));
  if (rules.version !== manifest.knowledge.version || rules.sha256 !== manifest.knowledge.digest ||
      rules.sha256 !== fingerprint(rules.files)) throw new Error('Rules manifest mismatch');
  for (const [path, expected] of Object.entries(rules.files)) {
    if (['public-role-descriptions', 'role-catalogue', 'wiki-reference'].includes(path)) continue;
    if (!/^(?:full\/(?:articles|roles)\/[a-zA-Z0-9_-]+|provenance)\.json$/.test(path)) throw new Error('Unexpected rules asset ' + path);
    if (await manifestHash(join(content, 'knowledge', path)) !== expected) throw new Error('Changed rules asset ' + path);
  }
  const timing = JSON.parse(await assetText(root, 'apps/server/src/application/ai-player/config/timing.json'));
  // Mirror the effective server input. Parsed delays have a stable trigger order and typingPauseMs is a no-op.
  const delays = Object.fromEntries(['opening', 'proactive', 'reply', 'prosecute', 'defense']
    .map(trigger => [trigger, timing.speechDelaysMs[trigger]]));
  const timings = Object.entries({ ...timing, typingPauseMs: 0, speechDelaysMs: delays }).sort(compareKeys);
  return { playerProtocol: currentProtocol, playerBundleSha256: fingerprint([currentProtocol, promptDigest, contentDigest, rules.sha256, timings]) };
}

async function describe(root, revision, web) {
  if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error('Expected full git revision');
  await access(join(web, 'index.html'));
  const sources = [];
  for (const file of ['package.json', 'pnpm-lock.yaml', 'apps/server/package.json'])
    sources.push([file, await fileHash(join(root, file))]);
  for (const path of ['apps/server/src', 'packages/persistence/migrations'])
    sources.push([path, await digestTree(join(root, path))]);
  sources.push(['packages/llm/content/storyteller', await digestTree(join(root, 'packages/llm/content/storyteller'))]);
  const packages = await readdir(join(root, 'packages'), { withFileTypes: true });
  for (const pkg of packages.filter(row => row.isDirectory()).map(row => row.name).sort()) {
    const manifest = 'packages/' + pkg + '/package.json';
    sources.push([manifest, await fileHash(join(root, manifest))]);
    const path = 'packages/' + pkg + '/src';
    sources.push([path, await digestTree(join(root, path))]);
  }
  const { knowledgeDirectory, knowledgeManifest } = await loadContentAssetPaths(root);
  const knowledgePath = fileURLToPath(knowledgeDirectory);
  sources.push([relative(root, knowledgePath).split(sep).join('/'), await digestTree(knowledgePath)]);
  return { revision, serverSha256: sha(JSON.stringify(sources)), webSha256: await digestTree(web, 'release.json'),
    knowledgeSha256: await manifestHash(knowledgeManifest),
    ...await describePlayerBundle(root) };
}
export async function stampRelease(root, revision) {
  const web = join(root, 'apps/web/dist'), result = await describe(root, revision, web);
  const text = JSON.stringify(result) + '\n';
  await writeFile(join(root, 'apps/server/release.json'), text);
  await writeFile(join(web, 'release.json'), text);
  return result;
}
async function webDifferences(root, web, recordedHash) {
  const reference = join(root, 'apps/web/dist');
  if (resolve(reference) === resolve(web)) return null;
  try {
    const before = new Map(), after = new Map();
    // Only diagnose against an independent copy that still matches the recorded release.
    if (await digestTree(reference, 'release.json', before) !== recordedHash) return null;
    await digestTree(web, 'release.json', after);
    return {
      reference,
      added: [...after.keys()].filter(path => !before.has(path)).sort(),
      removed: [...before.keys()].filter(path => !after.has(path)).sort(),
      changed: [...before.keys()].filter(path => after.has(path) && before.get(path) !== after.get(path)).sort(),
    };
  } catch {
    // Diagnostics are optional; an unreadable or invalid reference never makes verification pass.
    return null;
  }
}
export async function verifyRelease(root, revision, web = join(root, 'apps/web/dist')) {
  const expected = await describe(root, revision, web);
  for (const file of [join(root, 'apps/server/release.json'), join(web, 'release.json')]) {
    const observed = JSON.parse(await readFile(file, 'utf8'));
    if (!isDeepStrictEqual(expected, observed)) {
      const stamp = observed && typeof observed === 'object' ? observed : {};
      const fields = [...new Set([...Object.keys(expected), ...Object.keys(stamp)])]
        .filter(field => !isDeepStrictEqual(expected[field], stamp[field]))
        .map(field => ({ field, recorded: stamp[field], calculated: expected[field] }));
      const differences = fields.some(row => row.field === 'webSha256')
        ? await webDifferences(root, web, stamp.webSha256) : null;
      const lines = ['Release mismatch: ' + file, ...fields.map(row =>
        `  ${row.field}: recorded=${JSON.stringify(row.recorded) ?? '<missing>'}, calculated=${JSON.stringify(row.calculated) ?? '<missing>'}`)];
      if (differences) for (const kind of ['added', 'removed', 'changed']) {
        if (differences[kind].length) lines.push(`  Web files ${kind}: ${differences[kind].join(', ')}`);
      }
      const error = new Error(lines.join('\n'));
      Object.assign(error, { code: 'RELEASE_MISMATCH', fields, webDifferences: differences });
      throw error;
    }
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
