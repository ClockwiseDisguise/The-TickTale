import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { KNOWLEDGE_VERSION, selectBrief } from '../src/knowledge/brief.js';
import { KNOWLEDGE_VERSION as WIKI_VERSION, readFull, readRoleArticle } from '../src/knowledge/catalog.js';
import { publicRoleDescriptions } from '../src/public-role-descriptions.js';
import { buildManifest, checkPacket, verifyKnowledge } from '../scripts/wiki-verify.js';
import { extractSection, hash, sourceText } from '../scripts/wiki-source.js';
import { importWiki } from '../scripts/wiki-import.js';
import published from '../src/knowledge/brief/packets.json' with { type: 'json' };
import reviewed from '../src/knowledge/brief/reviewed-hashes.json' with { type: 'json' };
import type { ReviewedPacket } from '../src/knowledge/types.js';

describe('versioned role knowledge', () => {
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
  it('keeps linked conditions and exceptions together or omits the entire packet', async () => {
    const selected = selectBrief(KNOWLEDGE_VERSION, 'investigator', 'rules', [], 600);
    expect(selected.packets).toHaveLength(1);
    const packet = selected.packets[0]!;
    for (const condition of ['首个夜晚', '两名玩家', '爪牙角色', '其中一人', '醉酒', '中毒', '登记']) {
      expect(packet.text).toContain(condition);
    }
    expect(selectBrief(KNOWLEDGE_VERSION, 'Investigator', 'rules', [], packet.text.length - 1))
      .toMatchObject({ packets: [], omitted: 'budget' });
    const rules = await readFull(WIKI_VERSION, 'investigator', 'rules');
    expect(rules?.status).toBe('available');
    expect(rules?.paragraphs.some(p => packet.paragraphRefs.includes(p.id))).toBe(true);
  });

  it('links the extra day outcome to the pinned Mastermind role overview', async () => {
    const packet = selectBrief(KNOWLEDGE_VERSION, 'Mastermind', 'rules', [], 600).packets[0]!;
    expect(packet.text).toContain('无人被处决，善良获胜');
    const overview = await readFull(WIKI_VERSION, 'Mastermind', 'overview');
    expect(overview?.status).toBe('available');
    expect(overview?.source.url).toContain(encodeURIComponent('角色简介'));
    expect(overview?.paragraphRefs.some(ref => packet.paragraphRefs.includes(ref))).toBe(true);
  });

  it('separates the Investigator’s two names from a claim about both alignments', () => {
    const packet = selectBrief(KNOWLEDGE_VERSION, 'Investigator', 'rules', [], 600).packets[0]!;
    expect(packet.text).toContain('另一人也可能邪恶');
    expect(packet.text).toContain('说书人');
  });

  it('preserves Saint’s execution and ability conditions', () => {
    const packet = selectBrief(KNOWLEDGE_VERSION, 'Saint', 'rules', [], 600).packets[0]!;
    expect(packet.text).toContain('死于处决');
    expect(packet.text).toContain('能力有效');
  });

  it('distinguishes unknown roles and unsupported versions', async () => {
    expect(selectBrief(KNOWLEDGE_VERSION, 'custom', 'play', [], 600).omitted).toBe('missing');
    expect(selectBrief('unknown', 'Saint', 'rules', [], 600).omitted).toBe('version');
    expect(await readFull('unknown', 'Saint', 'rules')).toBeUndefined();
    expect(selectBrief(KNOWLEDGE_VERSION, 'Imp', 'bluff', [], 600).omitted).toBe('missing');
  });

  it('delivers a complete source-linked ability packet for each of the 72 public roles', async () => {
    for (const role of publicRoleDescriptions) {
      const selection = selectBrief(KNOWLEDGE_VERSION,role.id,'rules',[],600);
      expect(selection.packets, role.id).toHaveLength(1);
      const packet = selection.packets[0]!;
      const ability = await readFull(WIKI_VERSION,role.id,'ability');
      expect(packet.paragraphRefs.some(id => ability?.paragraphRefs.includes(id)),role.id).toBe(true);
      expect(selectBrief(KNOWLEDGE_VERSION,role.id,'rules',[],packet.text.length-1).packets).toEqual([]);
    }
  });

  it('accounts for each published packet in the independent AI review', async () => {
    const report = JSON.parse(await readFile(new URL('../../../docs/records/validation/role-knowledge/ai-semantic-cards-20261121.json', import.meta.url), 'utf8'));
    // A historical report attests to the exact release named in it.
    expect(report.knowledgeVersion).toBe(KNOWLEDGE_VERSION);
    expect(report.roles.map((r: { roleId: string }) => r.roleId).sort()).toEqual(publicRoleDescriptions.map(r => r.id).sort());
    let confirmed = 0, corrected = 0;
    for (const role of publicRoleDescriptions) {
      const row = report.roles.find((r: { roleId: string }) => r.roleId === role.id);
      const cards = published.filter(p => p.roleId === role.id);
      expect(Object.keys(row.cards).sort()).toEqual(cards.map(p => p.purpose).sort());
      for (const packet of cards) {
        const card = row.cards[packet.purpose];
        expect(row.revision).toBe(packet.sourceRevision);
        expect(card.packetSha256).toBe(hash(JSON.stringify(packet)));
        expect([...card.officialRefs, ...(card.repositoryRefs ?? [])].sort()).toEqual([...packet.paragraphRefs].sort());
        expect(card.officialRefs.length).toBeGreaterThan(0);
        for (const ref of card.officialRefs) expect(report.officialParagraphSha256[ref]).toMatch(/^[a-f0-9]{64}$/);
        if (card.status === 'corrected') {
          expect(card.finding).toBeTruthy();
          expect(card.previousPacketSha256).not.toBe(card.packetSha256);
          corrected++;
        } else {
          expect(card.status).toBe('confirmed');
          confirmed++;
        }
      }
    }
    expect(report.coverage).toMatchObject({ confirmed, corrected, packets: confirmed + corrected });
  });

  it('rebuilds the same content hashes and coverage using only local inputs', async () => {
    const published = await verifyKnowledge();
    expect(await buildManifest(WIKI_VERSION)).toEqual(published);
    expect(published.coverage).toMatchObject({ roles:72, localPlay:72, sourceBluff:51, sourceCounter:21, articles:2 });
    expect(published.coverage.playablePlugins).toBeLessThan(published.coverage.roles);
  });

  it('resolves each strategy to the pinned local paragraph or its external source receipt', async () => {
    for (const role of publicRoleDescriptions) {
      for (const purpose of ['play', role.category === 'minion' || role.category === 'demon' ? 'counter' : 'bluff'] as const) {
        const full = await readFull(WIKI_VERSION,role.id,purpose);
        const packet = selectBrief(KNOWLEDGE_VERSION,role.id,purpose,[],300).packets[0]!;
        expect(full?.source.revisionId,packet.id).toBe(packet.sourceRevision);
        for (const id of packet.paragraphRefs) expect(full?.paragraphRefs,packet.id).toContain(id);
      }
    }
  });

  it.each([
    ['Investigator.rules','首个夜晚','每个夜晚'],
    ['Investigator.rules','得知两名玩家','选择一名玩家'],
    ['Investigator.rules','其中一人登记为该角色','两人均为该角色'],
    ['Investigator.rules','不能从中确定是哪一人','能从中确定是哪一人'],
    ['Investigator.rules','醉酒或中毒',''],
    ['Investigator.rules','陌客可能登记为爪牙','爪牙可能登记为陌客'],
    ['Saint.rules','死于处决','被提名'],
    ['Saint.rules','都不触发','都触发'],
    ['Saint.play','可以','必须'],
  ])('rejects changed meaning independently of the wording hash (%s, %s)', (id, before, after) => {
    const base = published.find(p => p.id === id)! as ReviewedPacket;
    const altered = {...base, text:base.text.replace(before,after)};
    const hashes = {[id]:hash(JSON.stringify(altered))};
    expect(() => checkPacket(altered,hashes,{[base.roleId]:base.sourceRevision},new Set(base.paragraphRefs))).toThrow(/Changed/);
  });

  it('invalidates changed revisions, missing source paragraphs and unchecked wording', () => {
    const p = published.find(p => p.id === 'Saint.rules')! as ReviewedPacket;
    expect(() => checkPacket(p,reviewed,{Saint:p.sourceRevision+1},new Set(p.paragraphRefs))).toThrow(/revision/);
    expect(() => checkPacket(p,reviewed,{Saint:p.sourceRevision},new Set())).toThrow(/paragraph/);
    expect(() => checkPacket({...p,text:p.text+'额外结论。'},reviewed,{Saint:p.sourceRevision},new Set(p.paragraphRefs))).toThrow(/wording/);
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
