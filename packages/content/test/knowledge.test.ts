import { describe, expect, it } from 'vitest';
import { KNOWLEDGE_VERSION as WIKI_VERSION, readFull, readRoleArticle } from '../src/knowledge/full.js';
import { publicRoleDescriptions } from '../src/role-catalogue.js';
import { buildManifest, verifyKnowledge } from '../scripts/wiki-verify.js';
import { extractSection, sourceText } from '../scripts/wiki-source.js';
import { importWiki } from '../scripts/wiki-import.js';

describe('versioned full role knowledge', () => {
  it('serves Balloonist rules and play advice as repository content with an official citation', async () => {
    const rules = await readFull(WIKI_VERSION, 'balloonist', 'rules');
    expect(rules).toMatchObject({
      status: 'available',
      source: { origin: 'repository', url: 'https://wiki.bloodontheclocktower.com/index.php?title=Balloonist&oldid=3392' },
    });
    expect(rules?.paragraphs.map(p => p.text).join(' ')).toMatch(/死者.*自己/);
    const advice = await readFull(WIKI_VERSION, 'Balloonist', 'play');
    expect(advice?.paragraphs).toEqual(expect.arrayContaining([expect.objectContaining({
      id: expect.stringMatching(/^Balloonist\.play\./), text: expect.stringContaining('角色类型'),
    })]));
    expect(await readRoleArticle(WIKI_VERSION, 'Balloonist')).toBeUndefined();
  });

  it('ships all 72 complete articles, with their source advice in the correct role revision', async () => {
    let sections = 0;
    for (const role of publicRoleDescriptions) {
      const article = await readRoleArticle(WIKI_VERSION, role.id);
      expect(article?.map(s => s.heading), role.id).toEqual(expect.arrayContaining(['角色能力', '角色简介', '范例', '运作方式', '提示与技巧']));
      const purpose = role.category === 'minion' || role.category === 'demon' ? 'counter' : 'bluff';
      const advice = await readFull(WIKI_VERSION, role.id, purpose);
      expect(advice?.source.origin, role.id).toBe('wiki-original');
      expect(advice?.paragraphs.length, role.id).toBeGreaterThan(0);
      sections += article!.length;
    }
    expect(sections).toBe(702);
  });

  it('preserves pinned revisions, paragraph identifiers and source links', async () => {
    const rules = await readFull(WIKI_VERSION, 'investigator', 'rules');
    expect(rules?.source).toMatchObject({ origin: 'wiki-original', revisionId: 6197 });
    expect(rules?.paragraphRefs).toContain('Investigator.rules.38727327');
    const overview = await readFull(WIKI_VERSION, 'Mastermind', 'overview');
    expect(overview?.source.url).toContain('&oldid=6133#' + encodeURIComponent('角色简介'));
    expect(overview?.paragraphs).toContainEqual(expect.objectContaining({
      id: 'Mastermind.overview.cec8c443', text: expect.stringContaining('无论该玩家是否死于处决'),
    }));
    const saint = await readFull(WIKI_VERSION, 'saint', 'ability');
    expect(saint?.paragraphs).toEqual([{ id: 'Saint.ability.ad59acab', text: '如果你死于处决，你的阵营落败。' }]);
  });

  it('keeps repository articles on their versioned entry point', async () => {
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
    expect(published.coverage).toMatchObject({ roles:72, localPlay:72, sourceBluff:51, sourceCounter:21, articles:2 });
    expect(Object.keys(published.files).filter(path => path.startsWith('brief/'))).toEqual([]);
    expect(published.coverage.localOriginalSections).toBe(702);
  });

  it('preserves nested original paragraphs and safe links within the intended section', () => {
    const fragment = '<div class="mw-heading mw-heading2"><h2 id="策略">策略</h2></div><p>一<a href="/wiki/a">甲</a></p><ul><li>二<ol><li>三</li></ol></li></ul><script>bad()</script><a href="javascript:bad()">四</a><h2>其他</h2><p>五</p>';
    const result = extractSection(fragment,{id:'Test',name:'测试'},'bluff','策略');
    expect(sourceText(result.nodes)).toBe('一甲二三四');
    expect(result.paragraphs.map(p=>p.text)).toEqual(['一甲','二','三']);
    expect(JSON.stringify(result.nodes)).toContain('"tag":"ol"');
    expect(JSON.stringify(result.nodes)).toContain('https://clocktower-wiki.gstonegames.com/wiki/a');
    expect(JSON.stringify(result.nodes)).not.toContain('javascript:');
    expect(() => extractSection(fragment,{id:'Test',name:'测试'},'bluff','不存在')).toThrow(/Missing/);
  });

  it('refuses to create a distributable full copy without matching provenance', async () => {
    await expect(importWiki('missing-snapshot','unused-output')).rejects.toThrow(/redistribution grant/);
  });
});
