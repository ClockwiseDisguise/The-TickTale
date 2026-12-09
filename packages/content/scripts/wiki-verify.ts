import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { contentAssetPaths } from '../src/assets.mjs';
import { editionRoles, publicRoleDescriptions, ROLE_CATALOGUE_VERSION, roleCategoryNames } from '../src/role-catalogue.js';
import { WIKI_ORIGIN, WIKI_TITLE_ALIASES } from '../src/wiki-reference.js';
import { extractSourceParagraphs, paragraphId, type RoleWikiDetail, type RuleArticle } from '../src/knowledge/types.js';
import { hash, sourceText } from './wiki-source.js';

const { knowledgeDirectory, knowledgeManifest } = contentAssetPaths();
const readJson = async (file: URL) => JSON.parse(await readFile(file, 'utf8'));
const fingerprint = (value: unknown) => hash(JSON.stringify(value));
const sha256 = /^[a-f0-9]{64}$/;

type Reference = { id: string; sha256: string };

function verifyReferences(references: readonly Reference[], paragraphs: ReadonlyMap<string, string>, location: string) {
  if (!references.length || references.some(row => paragraphs.get(row.id) !== row.sha256)) {
    throw Error('Changed source paragraph references: ' + location);
  }
}

function verifyRole(id: string, full: RoleWikiDetail) {
  const source = full.citedSection;
  if (!Number.isSafeInteger(full.source.revisionId) || full.source.revisionId < 1 ||
      !source || !full.source.sections[source.section] || !sha256.test(source.sha256) || !source.paragraphs.length) {
    throw Error('Source receipt mismatch: ' + id);
  }
  let originals = 0;
  for (const section of Object.values(full.originals ?? {})) {
    if (!section.nodes.length || !section.paragraphs.length) throw Error('Empty original: ' + id);
    originals++;
  }
  if (!full.readingSections) return originals;

  const purposeByHeading = new Map(Object.entries(full.source.sections).map(([purpose, title]) => [title, purpose]));
  purposeByHeading.set('角色能力', 'ability');
  purposeByHeading.set('角色简介', 'overview');
  const paragraphs = new Map<string, string>();
  for (const section of full.readingSections) {
    if (!section.heading || !section.nodes.length) throw Error('Empty article section: ' + id);
    const purpose = purposeByHeading.get(section.heading) ?? section.heading;
    const sectionParagraphs = section.paragraphs ?? extractSourceParagraphs(id, purpose, section.nodes);
    for (const paragraph of sectionParagraphs) {
      if (paragraphId(id, purpose, paragraph.text) !== paragraph.id) throw Error('Changed paragraph ID: ' + paragraph.id);
      paragraphs.set(paragraph.id, hash(paragraph.text));
    }
  }
  verifyReferences(full.abilityReferences, paragraphs, id + '/ability');
  if (full.overviewReferences?.length) verifyReferences(full.overviewReferences, paragraphs, id + '/overview');
  verifyReferences(source.paragraphs, paragraphs, id + '/' + source.section);
  const advice = full.readingSections.find(section => section.heading === full.source.sections[source.section]);
  if (!advice || hash(sourceText(advice.nodes)) !== source.sha256) throw Error('Published advice differs: ' + id);
  return originals + full.readingSections.length;
}

export async function buildManifest(version: string, assetRoot = knowledgeDirectory) {
  if (typeof version !== 'string' || !version.trim()) throw Error('Missing knowledge manifest version');
  const json = (path: string) => readJson(new URL(path, assetRoot));
  const roles: Record<string, RoleWikiDetail['source']> = {};
  const licensed: string[] = [];
  const files: Record<string, string> = {};
  let plays = 0, bluffs = 0, counters = 0, originals = 0;
  for (const role of publicRoleDescriptions) {
    const path = 'full/roles/' + role.id + '.json';
    const full: RoleWikiDetail = await json(path);
    const originalCount = verifyRole(role.id, full);
    if (originalCount) licensed.push(role.id);
    originals += originalCount;
    roles[role.id] = full.source;
    files[path] = fingerprint(full);
    if (full.playTips?.length || full.readingSections?.some(section => section.heading === full.source.sections.play)) plays++;
    if (full.source.sections.bluff) bluffs++;
    if (full.source.sections.counter) counters++;
  }
  for (const id of ['rules', 'details']) {
    const path = 'full/articles/' + id + '.json';
    const article: RuleArticle = await json(path);
    if (article.id !== id || !article.title.trim() || !article.blocks.length) throw Error('Invalid article: ' + path);
    files[path] = fingerprint(article);
  }
  files['public-role-descriptions'] = fingerprint(publicRoleDescriptions);
  files['role-catalogue'] = fingerprint({ version: ROLE_CATALOGUE_VERSION, editionRoles, roleCategoryNames });
  files['wiki-reference'] = fingerprint({ origin: WIKI_ORIGIN, titleAliases: WIKI_TITLE_ALIASES });
  if (licensed.length) {
    const grant = await json('provenance.json');
    if (grant.origin !== WIKI_ORIGIN || typeof grant.evidenceSha256 !== 'string' || !sha256.test(grant.evidenceSha256) ||
        licensed.some(id => grant.revisions?.[id] !== roles[id]?.revisionId)) {
      throw Error('Missing release provenance for licensed originals');
    }
    files['provenance.json'] = fingerprint(grant);
  }
  return { version, origin: WIKI_ORIGIN, edition: originals ? 'licensed-originals' : 'repository-text-and-source-references', roles,
    coverage: { roles: publicRoleDescriptions.length, articles: 2, localPlay: plays, sourceBluff: bluffs, sourceCounter: counters, localOriginalSections: originals },
    review: { sourceComparison: 'Codex, 2026-11-21', independentHumanReview: 'pending' },
    files, sha256: fingerprint(files) };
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
