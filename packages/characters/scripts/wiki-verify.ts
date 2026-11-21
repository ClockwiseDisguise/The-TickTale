import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { publicRoleDescriptions } from '../src/public-role-descriptions.js';
import { publicRoleMechanic } from '../src/reference.js';
import { createOfficialRegistry } from '../src/registry.js';
import { paragraphId, roleParagraphs, type ReviewedPacket, type RoleWikiDetail, type RuleArticle } from '../src/knowledge/types.js';
import { hash, sourceText } from './wiki-source.js';

const dir = new URL('../src/knowledge/', import.meta.url);
const json = async (path: string) => JSON.parse(await readFile(new URL(path, dir), 'utf8'));
const fingerprint = (data: unknown) => hash(JSON.stringify(data));
type Reviewed = Record<string, string>;

// Check the critical rules independently of the wording receipt. The other reviewed
// wording and its citations remain pinned until compared against the source again.
const requiredConditions: Record<string, string[]> = {
  'Saint.rules': ['能力有效时', '死于处决', '其阵营落败', '都不触发', '醉酒或中毒', '失效', '小怪宝', '最后一名存活恶魔'],
  'Investigator.rules': ['首个夜晚', '得知两名玩家', '一个特定爪牙角色', '其中一人登记为该角色', '不能从中确定是哪一人',
    '醉酒或中毒', '人选或角色可能失实', '陌客可能登记为爪牙', '间谍可能登记为非爪牙', '得知没有爪牙', '另一人也可能邪恶', '说书人'],
  'Mastermind.rules': ['无人被处决，善良获胜', '即便被处决者没死'],
};

export function checkPacket(packet: ReviewedPacket, reviewed: Reviewed, revisions: Record<string,number>, refs: Set<string>) {
  if (packet.review !== 'source-checked') return;
  if (packet.sourceRevision !== revisions[packet.roleId]) throw Error('Changed revision: ' + packet.id);
  if (!packet.paragraphRefs.length || packet.paragraphRefs.some(ref => !refs.has(ref))) throw Error('Missing source paragraph: ' + packet.id);
  if ((requiredConditions[packet.id] ?? []).some(condition => !packet.text.includes(condition))) throw Error('Changed rule condition: ' + packet.id);
  if (packet.purpose !== 'rules' && (!packet.text.includes('可以') || /必须|务必/.test(packet.text))) throw Error('Changed strategy modality: ' + packet.id);
  if (!packet.text.trim() || reviewed[packet.id] !== fingerprint(packet)) throw Error('Packet differs from source-checked wording or citations: ' + packet.id);
}

export async function buildManifest(version: string, assetRoot = dir) {
  const json = async (path: string) => JSON.parse(await readFile(new URL(path, assetRoot), 'utf8'));
  const packets: ReviewedPacket[] = await json('brief/packets.json');
  const reviewed: Reviewed = await json('brief/reviewed-hashes.json');
  const briefEdition: { version: string } = await json('brief/edition.json');
  const roles: Record<string, RoleWikiDetail['source']> = {};
  const revisions: Record<string, number> = {};
  const licensed: string[] = [];
  const files: Record<string,string> = {};
  const refs = new Set<string>();
  let plays = 0, bluffs = 0, counters = 0, originals = 0;
  for (const role of publicRoleDescriptions) {
    const path = 'full/roles/' + role.id + '.json';
    const full: RoleWikiDetail = await json(path);
    roles[role.id] = full.source;
    revisions[role.id] = full.source.revisionId;
    const source = full.citedSection;
    if (!source || !full.source.sections[source.section]) throw Error('Source receipt mismatch: ' + role.id);
    files[path] = fingerprint(full);
    refs.add(paragraphId(role.id, 'ability', role.text));
    for (const p of [...full.abilityReferences, ...(full.overviewReferences ?? [])]) refs.add(p.id);
    for (const p of [...roleParagraphs(role.id, 'rules', full.rules), ...roleParagraphs(role.id, 'play', full.playTips), ...source.paragraphs]) refs.add(p.id);
    if (full.playTips.length) plays++;
    if (full.source.sections.bluff) bluffs++;
    if (full.source.sections.counter) counters++;
    for (const section of Object.values(full.originals ?? {})) {
      if (!section.nodes.length || !section.paragraphs.length) throw Error('Empty original: ' + role.id);
      originals++;
    }
    if (full.readingSections) {
      for (const section of full.readingSections) {
        if (!section.heading || !section.nodes.length) throw Error('Empty article section: ' + role.id);
        for (const p of section.paragraphs) refs.add(p.id);
      }
      const advice = full.readingSections.find(s => s.heading === full.source.sections[source.section]);
      if (!advice || hash(sourceText(advice.nodes)) !== source.sha256) throw Error('Published advice differs: ' + role.id);
      originals += full.readingSections.length;
    }
    if (full.readingSections?.length || Object.keys(full.originals ?? {}).length) licensed.push(role.id);
  }
  for (const id of ['rules','details']) {
    const path = 'full/articles/' + id + '.json';
    const article: RuleArticle = await json(path);
    files[path] = fingerprint(article);
    for (const block of article.blocks) {
      const texts = block.kind === 'list' ? block.items.flatMap(i => [i.text, ...(i.details ?? [])]) : [block.text];
      for (const text of texts) refs.add(paragraphId(id,'article',text));
    }
  }
  if (new Set(packets.map(p => p.id)).size !== packets.length) throw Error('Duplicate packet ID');
  for (const p of packets) checkPacket(p, reviewed, revisions, refs);
  files['brief/packets.json'] = fingerprint(packets);
  files['brief/edition.json'] = fingerprint(briefEdition);
  files['brief/reviewed-hashes.json'] = fingerprint(reviewed);
  files['public-role-descriptions'] = fingerprint(publicRoleDescriptions);
  if (originals) {
    const grant = await json('provenance.json');
    if (grant.origin !== 'https://clocktower-wiki.gstonegames.com' || !/^[a-f0-9]{64}$/.test(grant.evidenceSha256)
      || licensed.some(id => grant.revisions?.[id] !== revisions[id])) {
      throw Error('Missing release provenance for licensed originals');
    }
    files['provenance.json'] = fingerprint(grant);
  }
  return {version,briefVersion:briefEdition.version,origin:'https://clocktower-wiki.gstonegames.com',edition: originals ? 'licensed-originals' : 'repository-text-and-source-references',roles,
    coverage: { roles: publicRoleDescriptions.length, articles: 2, localPlay: plays, sourceBluff: bluffs, sourceCounter: counters, localOriginalSections: originals,
      playablePlugins: createOfficialRegistry().all().length, mechanicMappings: publicRoleDescriptions.filter(r => publicRoleMechanic(r.id)).length,
      packets: Object.fromEntries(['rules','play','bluff','counter'].map(k => [k, packets.filter(p=>p.purpose === k && p.review === 'source-checked').length])) },
    review: { sourceComparison: 'Codex, 2026-11-21', independentHumanReview: 'pending' },
    files, sha256: fingerprint(files) };
}

export async function verifyKnowledge() {
  const manifest = await json('manifest.json');
  const rebuilt = await buildManifest(manifest.version);
  if (JSON.stringify(manifest) !== JSON.stringify(rebuilt)) throw Error('Manifest differs from local materials: ' + rebuilt.sha256);
  return rebuilt;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const result = await verifyKnowledge();
  console.log(JSON.stringify({version: result.version, sha256: result.sha256, coverage: result.coverage},null,2));
}
