import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { contentAssetPaths } from '../src/assets.mjs';
import { allRoleIndexEntries, editionRoles, ROLE_CATALOGUE_VERSION, roleCategoryNames } from '../src/role-catalogue.js';
import { WIKI_ORIGIN, WIKI_TITLE_ALIASES } from '../src/wiki-reference.js';
import type { RoleWikiDocument, RoleWikiSource, RuleArticle } from '../src/knowledge/types.js';

const { knowledgeDirectory, knowledgeManifest } = contentAssetPaths();
const readJson = async (file: URL) => JSON.parse(await readFile(file, 'utf8'));
const fingerprint = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export async function buildManifest(version: string, assetRoot = knowledgeDirectory) {
  if (typeof version !== 'string' || !version.trim()) throw Error('Missing knowledge manifest version');
  const json = (path: string) => readJson(new URL(path, assetRoot));
  const roles: Record<string, RoleWikiSource> = {};
  const files: Record<string, string> = {};
  let plays = 0, bluffs = 0, counters = 0, examples = 0, flavors = 0;

  for (const entry of allRoleIndexEntries) {
    const path = 'roles/' + entry.id + '.json';
    const doc: RoleWikiDocument = await json(path);
    const revision = doc.source?.revisionId;
    if (entry.edition !== 'custom' && (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1)) {
      throw Error('Invalid source revision: ' + entry.id);
    }
    roles[entry.id] = doc.source;
    files[path] = fingerprint(doc);
    if (doc.flavor?.trim()) flavors++;
    if (doc.sections.examples?.length) examples++;
    if (doc.sections.play?.length) plays++;
    if (doc.sections.bluff?.length) bluffs++;
    if (doc.sections.counter?.length) counters++;
  }

  const articleIds = ['rules', 'details', 'guide'] as const;
  for (const id of articleIds) {
    const path = 'articles/' + id + '.json';
    const article: RuleArticle = await json(path);
    if (article.id !== id || !article.title.trim() || !article.blocks.length) throw Error('Invalid article: ' + path);
    files[path] = fingerprint(article);
  }

  files['roles-index.json'] = fingerprint(allRoleIndexEntries);
  files['role-catalogue'] = fingerprint({ version: ROLE_CATALOGUE_VERSION, editionRoles, roleCategoryNames });
  files['wiki-reference'] = fingerprint({ origin: WIKI_ORIGIN, titleAliases: WIKI_TITLE_ALIASES });

  return {
    version,
    origin: WIKI_ORIGIN,
    roles,
    coverage: { roles: allRoleIndexEntries.length, articles: articleIds.length, flavors, examples, plays, bluffs, counters },
    files,
    sha256: fingerprint(files),
  };
}

export async function verifyKnowledge() {
  const manifest = await readJson(knowledgeManifest);
  const rebuilt = await buildManifest(manifest.version);
  if (JSON.stringify(manifest) !== JSON.stringify(rebuilt)) throw Error('Manifest differs from local materials: ' + rebuilt.sha256);
  return rebuilt;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const result = await verifyKnowledge();
  console.log(JSON.stringify({ version: result.version, sha256: result.sha256, coverage: result.coverage }, null, 2));
}
