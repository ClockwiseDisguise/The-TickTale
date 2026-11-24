import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contentAssetPaths } from '../src/assets.mjs';
import { publicRoleDescriptions } from '../src/role-catalogue.js';
import { KNOWLEDGE_VERSION, sourceMetadata } from '../src/knowledge/full.js';
import type { ReadingSection } from '../src/knowledge/types.js';
import { wikiTitle } from '../src/wiki-reference.js';
import { importWiki } from './wiki-import.js';
import { extractArticle, hash, sourceText } from './wiki-source.js';

const input = process.argv[2];
if (!input) throw Error('Usage: wiki:local SNAPSHOT_DIR');
const references = await importWiki(resolve(input));
const roles: Record<string, { revisionId: number; sections: ReadingSection[] }> = {};
for (const role of publicRoleDescriptions) {
  const ref = references[role.id]!;
  const { parse } = JSON.parse(await readFile(join(resolve(input), role.id + '.json'), 'utf8'));
  if (parse.title !== wikiTitle(role) || parse.revid !== ref.revisionId) throw Error('Snapshot changed: ' + role.id);
  const anchors = sourceMetadata[role.id]!.sections;
  const sections = extractArticle(parse.text, role, anchors);
  for (const name of ['角色能力', '角色简介', ...Object.values(anchors)]) {
    if (!sections.some(section => section.heading === name)) throw Error('Missing ' + role.id + '/' + name);
  }
  const advice = sections.find(section => section.heading === ref.anchor)!;
  if (hash(sourceText(advice.nodes)) !== ref.sha256) throw Error('Changed advice: ' + role.id);
  roles[role.id] = { revisionId: ref.revisionId, sections };
}

const { localWikiDirectory: directory } = contentAssetPaths();
await mkdir(directory, { recursive: true });
const destination = new URL(KNOWLEDGE_VERSION + '.json', directory);
const temporary = new URL(randomUUID() + '.tmp', directory);
try {
  await writeFile(temporary, JSON.stringify({ version: KNOWLEDGE_VERSION, roles }), { flag: 'wx' });
  await rename(temporary, destination);
} finally {
  await rm(temporary, { force: true });
}
console.log('Local Wiki:', Object.keys(roles).length, 'roles,',
  Object.values(roles).reduce((n, role) => n + role.sections.length, 0), 'sections.', fileURLToPath(destination));
