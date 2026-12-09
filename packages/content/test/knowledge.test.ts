import { describe, expect, it } from 'vitest';
import { KNOWLEDGE_VERSION as WIKI_VERSION, readFull, readRoleDocument } from '../src/knowledge/full.js';
import { allRoleDescriptions } from '../src/role-catalogue.js';
import { buildManifest, verifyKnowledge } from '../scripts/wiki-verify.js';

describe('unified versioned role knowledge', () => {
  it('ships flavor text, overview, examples and rules for all 132 roles', async () => {
    for (const role of allRoleDescriptions) {
      const doc = await readRoleDocument(WIKI_VERSION, role.id);
      expect(doc?.flavor?.trim().length, role.id).toBeGreaterThan(0);
      expect(doc?.sections.overview?.length, `${role.id}/overview`).toBeGreaterThan(0);
      expect(doc?.sections.examples?.length, `${role.id}/examples`).toBeGreaterThan(0);
      expect(doc?.sections.rules?.length, `${role.id}/rules`).toBeGreaterThan(0);
    }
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
    expect(await readFull('unknown-edition', 'Saint', 'rules')).toBeUndefined();
    expect(await readFull(WIKI_VERSION, 'unknown-role', 'rules')).toBeUndefined();
  });

  it('rebuilds the same content hashes and coverage using only local inputs', async () => {
    const published = await verifyKnowledge();
    expect(await buildManifest(WIKI_VERSION)).toEqual(published);
    expect(published.coverage).toMatchObject({ roles: 132, articles: 2, flavors: 132, examples: 132 });
  });
});
