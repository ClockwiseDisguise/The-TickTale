import { describe, expect, it } from 'vitest';
import { KNOWLEDGE_VERSION as WIKI_VERSION, readFull, readRoleDocument } from '../src/knowledge/full.js';
import { allRoleDescriptions, allRoleIndexEntries, experimentalRoleDescriptions, publicRoleAssetId, publicRoleDescriptions } from '../src/role-catalogue.js';
import { verifyKnowledge } from '../scripts/wiki-verify.js';

describe('unified versioned role knowledge', () => {
  it('ships flavor text, overview, examples and rules for every role', async () => {
    for (const role of allRoleDescriptions) {
      const doc = await readRoleDocument(WIKI_VERSION, role.id);
      expect(doc?.flavor?.trim().length, role.id).toBeGreaterThan(0);
      expect(doc?.sections.overview?.length, `${role.id}/overview`).toBeGreaterThan(0);
      expect(doc?.sections.examples?.length, `${role.id}/examples`).toBeGreaterThan(0);
      expect(doc?.sections.rules?.length, `${role.id}/rules`).toBeGreaterThan(0);
    }
  });

  it('keeps the two Huadeng seasons distinct and credits their summaries as references', async () => {
    expect(publicRoleDescriptions).toHaveLength(72);
    expect(experimentalRoleDescriptions).toHaveLength(63);
    for (const [edition, count] of [['huadeng-1', 25], ['huadeng-2', 22]] as const) {
      const entries = allRoleIndexEntries.filter(role => role.edition === edition);
      expect(entries).toHaveLength(count);
      for (const { id, englishName, source } of entries) {
        expect(publicRoleAssetId(englishName!), id).toBe(id.toLowerCase());
        const rules = await readFull(WIKI_VERSION, id.toLowerCase(), 'rules');
        expect(rules?.source, id).toEqual({ origin: 'wiki-reference', revisionId: source.revisionId, url: source.url });
        expect(source.url, id).toContain('&oldid=' + source.revisionId);
      }
    }
  });

  it('resolves English script spellings to the same Huadeng role and knowledge', async () => {
    expect(publicRoleAssetId('mr_misfortune')).toBe('shaxing');
    expect(publicRoleAssetId('Yin-Yang Diviner')).toBe('yinyangshi');
    expect((await readFull(WIKI_VERSION, 'Mr Misfortune', 'rules'))?.source.revisionId).toBe(3551);
  });

  it('preserves source revisions, paragraph identifiers and section links', async () => {
    const rules = await readFull(WIKI_VERSION, 'investigator', 'rules');
    expect(rules?.source).toMatchObject({ origin: 'wiki-original', revisionId: 6197 });
    expect(rules?.paragraphs.length).toBeGreaterThan(0);
    const examples = await readFull(WIKI_VERSION, 'investigator', 'examples');
    expect(examples?.status).toBe('available');
    expect(examples?.paragraphs.length).toBeGreaterThan(0);
    const overview = await readFull(WIKI_VERSION, 'Mastermind', 'overview');
    expect(overview?.source.url).toContain('&oldid=6133#' + encodeURIComponent('角色简介'));
    const saint = await readFull(WIKI_VERSION, 'saint', 'ability');
    expect(saint?.paragraphs).toEqual([{ id: 'Saint.ability.ad59acab', text: '如果你死于处决，你的阵营落败。' }]);
  });

  it('keeps rule articles on their versioned entry point', async () => {
    const rules = await readFull(WIKI_VERSION, 'rules', 'article');
    expect(rules?.source.origin).toBe('repository');
    expect(rules?.article?.title).toBe('规则概要');
    expect(rules?.paragraphRefs).toContain('rules.article.d273a59c');
    const details = await readFull(WIKI_VERSION, 'details', 'article');
    expect(details?.article?.title).toBe('重要细节');
    expect(details?.paragraphRefs).toContain('details.article.242faf51');
    const guide = await readFull(WIKI_VERSION, 'guide', 'article');
    expect(guide?.article?.title).toBe('用户手册');
    expect(guide?.article?.origin).toBe('guide');
    expect(guide?.paragraphs.some(paragraph => paragraph.text.includes('为什么看不到其他房间或房间列表'))).toBe(true);
    expect(await readFull('unknown-edition', 'Saint', 'rules')).toBeUndefined();
    expect(await readFull(WIKI_VERSION, 'unknown-role', 'rules')).toBeUndefined();
  });

  it('rebuilds the same content hashes and coverage using only local inputs', async () => {
    const published = await verifyKnowledge();
    expect(published.coverage).toMatchObject({ roles: 182, articles: 3, flavors: 182, examples: 182 });
  });
});
