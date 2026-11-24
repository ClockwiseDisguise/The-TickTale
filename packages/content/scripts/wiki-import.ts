import { cp, readFile, writeFile, mkdtemp, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { contentAssetPaths } from '../src/assets.mjs';
import { publicRoleDescriptions } from '../src/role-catalogue.js';
import { WIKI_ORIGIN, wikiTitle } from '../src/wiki-reference.js';
import type { RoleWikiDetail } from '../src/knowledge/types.js';
import { extractArticle, extractSection, hash, sourceText } from './wiki-source.js';
import { buildManifest } from './wiki-verify.js';

const root = fileURLToPath(contentAssetPaths().knowledgeDirectory);
const receiptsPath = new URL('../../../docs/records/validation/role-knowledge/wiki-guides-20261118.json', import.meta.url);
const readJson = async (path: string | URL) => JSON.parse(await readFile(path, 'utf8'));
interface Receipt { id: string; revisionId: number; anchor: string; sha256: string }
interface Grant { origin: string; scope: string; evidence: string; evidenceSha256: string; releaseVersion: string; revisions: Record<string, number> }

/** No network and no mutation of the previous release. Publish candidates go to a new directory. */
export async function importWiki(snapshotDir: string, output?: string, grantFile?: string) {
  const receipts = (await readJson(receiptsPath)).sourceTextReceipts as Receipt[];
  const grant: Grant | undefined = grantFile ? await readJson(grantFile) : undefined;
  if (output) {
    if (grant?.origin !== WIKI_ORIGIN || grant.scope !== 'redistribution' || !grant.evidence?.trim() || !grantFile ||
      !grant.releaseVersion?.trim() || grant.releaseVersion === (await readJson(join(root,'manifest.json'))).version) {
      throw new Error('A documented redistribution grant, matching origin and a new release version are required');
    }
    const covered = Object.keys(grant.revisions ?? {});
    if (!covered.length || covered.some(id => !publicRoleDescriptions.some(role => role.id === id))) throw Error('Grant must name covered catalogue role revisions');
    if (hash(await readFile(resolve(dirname(grantFile),grant.evidence),'utf8')) !== grant.evidenceSha256) throw Error('Grant documentation hash mismatch');
    if ((resolve(output) + sep).startsWith(resolve(root) + sep)) throw Error('Stage a new release outside the active knowledge directory');
  }
  if (output && await stat(output).catch(() => null)) throw new Error('Choose a new release directory');
  const references: Record<string, { revisionId: number; anchor: string; sha256: string; paragraphs: {id: string; sha256: string}[] }> = {};
  const stage = output ? await mkdtemp(join(dirname(resolve(output)), '.wiki-import-')) : undefined;
  try {
    if (stage) await cp(root, stage, { recursive: true });
    for (const role of publicRoleDescriptions) {
      const detail: RoleWikiDetail = await readJson(join(root, 'full/roles', role.id + '.json'));
      const receipt = receipts.find(row => row.id === role.id);
      const { parse } = await readJson(join(snapshotDir, role.id + '.json'));
      if (!receipt || parse.title !== wikiTitle(role) || parse.revid !== detail.source.revisionId || receipt.revisionId !== parse.revid || typeof parse.text !== 'string') throw new Error('Snapshot identity or revision mismatch: ' + role.id);
      const ability = extractSection(parse.text, role, 'ability', '角色能力');
      const abilityReferences = ability.paragraphs.map(p => ({id:p.id,sha256:hash(p.text)}));
      if (JSON.stringify(abilityReferences) !== JSON.stringify(detail.abilityReferences)) throw Error('Changed source ability: ' + role.id);
      if (detail.overviewReferences?.length) {
        const overview = extractSection(parse.text, role, 'overview', '角色简介');
        const byId = new Map(overview.paragraphs.map(p => [p.id, hash(p.text)]));
        for (const ref of detail.overviewReferences) {
          if (byId.get(ref.id) !== ref.sha256) throw Error('Changed role overview reference: ' + ref.id);
        }
      }
      const purpose = detail.source.sections.bluff ? 'bluff' : 'counter';
      const anchor = detail.source.sections[purpose];
      if (!anchor || anchor !== receipt.anchor) throw new Error('Source anchor mismatch: ' + role.id);
      const advice = extractSection(parse.text, role, purpose, anchor);
      const sha256 = hash(sourceText(advice.nodes));
      if (sha256 !== receipt.sha256) throw new Error('Section differs from the pinned full-text receipt: ' + role.id);
      references[role.id] = { revisionId: parse.revid, anchor, sha256,
        paragraphs: advice.paragraphs.map(p => ({ id: p.id, sha256: hash(p.text) })) };
      if (JSON.stringify(detail.citedSection?.paragraphs) !== JSON.stringify(references[role.id]?.paragraphs)) throw Error('Changed paragraph references: ' + role.id);
      if (stage && grant && Object.hasOwn(grant.revisions, role.id)) {
        if (grant.revisions[role.id] !== parse.revid) throw new Error('Grant does not cover this revision: ' + role.id);
        const sections = extractArticle(parse.text, role, detail.source.sections);
        for (const name of ['角色能力', '角色简介', ...Object.values(detail.source.sections)]) {
          if (!sections.find(section => section.heading === name)?.paragraphs.length) throw Error('Missing source content: ' + role.id + '/' + name);
        }
        const publishedAdvice = sections.find(section => section.heading === anchor)!;
        if (hash(sourceText(publishedAdvice.nodes)) !== sha256) throw Error('Published advice differs: ' + role.id);
        detail.readingSections = sections;
        delete detail.originals;
        await writeFile(join(stage, 'full/roles', role.id + '.json'), JSON.stringify(detail, null, 2) + '\n');
      }
    }
    if (stage && output && grant) {
      // Keep the grant itself outside the distributable release.
      await writeFile(join(stage, 'provenance.json'), JSON.stringify({ origin: grant.origin, evidenceSha256: grant.evidenceSha256, revisions: grant.revisions }, null, 2) + '\n');
      const manifest = await buildManifest(grant.releaseVersion, pathToFileURL(stage + sep));
      await writeFile(join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
      await rename(stage, output);
    }
    return references;
  } finally {
    if (stage) await rm(stage, { recursive: true, force: true });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [snapshotDir, output, grantFile] = process.argv.slice(2);
  if (!snapshotDir) throw new Error('wiki:import SNAPSHOT_DIR [NEW_OUTPUT_DIR GRANT_JSON]');
  const references = await importWiki(snapshotDir, output, grantFile);
  console.log('Verified ' + Object.keys(references).length + ' pinned source revisions.');
}
