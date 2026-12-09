import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ROLES, SCRIPTS, roleById } from '../../src/shared/roles/catalog';
import { KNOWLEDGE_VERSION, readFull } from '@ticktale/content/knowledge/full';
import { WIKI_ORIGIN, WIKI_TITLE_ALIASES, wikiSectionUrl, wikiTitle, wikiUrl as wikiSourceUrl } from '@ticktale/content/wiki-reference';
import { wikiRoleHash, wikiRoleIdFromHash, wikiTabFromHash, wikiTabHash, wikiUrl } from '../../src/features/wiki/wikiLinks';

const avatarDir = fileURLToPath(new URL('../../../../public/char-avatar/', import.meta.url));

describe('wiki links', () => {
  it('uses local deep links for every role reference', () => {
    for (const role of ROLES) expect(wikiUrl(role)).toBe(wikiRoleHash(role.id));
  });
  it('encodes ordinary role titles', () => {
    expect(wikiSourceUrl({ id: 'Washerwoman', name: '洗衣妇' })).toBe(`${WIKI_ORIGIN}/index.php?title=${encodeURIComponent('洗衣妇')}`);
  });

  it('keeps explicit source sections external while ordinary references stay local', () => {
    const role = { id: 'Washerwoman', name: '洗衣妇' };
    expect(wikiUrl(role)).toBe('#wiki/Washerwoman');
    expect(wikiSectionUrl(role, '规则细节')).toBe('https://clocktower-wiki.gstonegames.com/index.php?title=%E6%B4%97%E8%A1%A3%E5%A6%87#%E8%A7%84%E5%88%99%E7%BB%86%E8%8A%82');
  });

  it('maps the two catalogue names that differ from wiki page titles', () => {
    expect(wikiTitle({ id: 'Eviltwin', name: '邪恶双子' })).toBe('镜像双子');
    expect(wikiTitle({ id: 'Nodashii', name: '诺·达鲺' })).toBe('诺-达鲺');
    expect(wikiSourceUrl({ id: 'Eviltwin', name: '邪恶双子' })).toContain(encodeURIComponent('镜像双子'));
    expect(wikiSourceUrl({ id: 'Nodashii', name: '诺·达鲺' })).toContain(encodeURIComponent('诺-达鲺'));
  });

  it('keeps every alias key attached to a real role', () => {
    for (const id of Object.keys(WIKI_TITLE_ALIASES)) expect(roleById(id), id).toBeTruthy();
  });

  it('reserves tab hashes while keeping role deep links', () => {
    expect(wikiTabFromHash('#wiki/rules')).toBe('rules');
    expect(wikiTabFromHash('#wiki/details')).toBe('details');
    expect(wikiTabFromHash('#wiki/Washerwoman')).toBeNull();
    expect(wikiRoleIdFromHash('#wiki/rules')).toBeNull();
    expect(wikiRoleIdFromHash('#wiki/details')).toBeNull();
    expect(wikiRoleIdFromHash('#wiki/Washerwoman')).toBe('Washerwoman');
    expect(wikiTabHash('roles')).toBe('#wiki');
    expect(wikiTabHash('rules')).toBe('#wiki/rules');
    expect(wikiTabHash('details')).toBe('#wiki/details');
    expect(wikiRoleHash('Washerwoman')).toBe('#wiki/Washerwoman');
  });

  it('produces unique role-title urls, preserving explicitly untranslated role names', () => {
    const urls = ROLES.map(wikiSourceUrl);
    expect(new Set(urls).size).toBe(ROLES.length);
    for (const role of ROLES) if (wikiTitle(role) !== role.id) expect(wikiSourceUrl(role)).not.toContain(role.id);
  });

  it('ships a local avatar for every role in the three standard scripts', () => {
    for (const id of new Set(SCRIPTS.flatMap(script => script.roles))) expect(existsSync(`${avatarDir}${id}.webp`), id).toBe(true);
  });

  it('ships play paragraphs for every role independently of executable plugins', async () => {
    for (const role of ROLES) {
      const detail = await readFull(KNOWLEDGE_VERSION, role.id, 'play');
      if (detail?.status === 'available') {
        expect(detail.paragraphs.length, role.id).toBeGreaterThan(0);
        expect(detail.paragraphs.every(p => p.text.trim().length > 0 && p.id.startsWith(role.id)), role.id).toBe(true);
      } else {
        const rules = await readFull(KNOWLEDGE_VERSION, role.id, 'rules');
        expect(rules?.paragraphs.length, role.id).toBeGreaterThan(0);
      }
    }
  });
});
