import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ROLES, roleById } from '../src/features/game/catalog';
import { ROLE_WIKI_DETAILS } from '../src/features/wiki/roleWikiDetails';
import { WIKI_ORIGIN, WIKI_TITLE_ALIASES, wikiTitle, wikiUrl } from '../src/features/wiki/wikiLinks';

const avatarDir = fileURLToPath(new URL('../../../public/char-avatar/', import.meta.url));

describe('wiki links', () => {
  it('encodes ordinary role titles', () => {
    expect(wikiUrl({ id: 'Washerwoman', name: '洗衣妇' })).toBe(`${WIKI_ORIGIN}/index.php?title=${encodeURIComponent('洗衣妇')}`);
  });

  it('maps the two catalogue names that differ from wiki page titles', () => {
    expect(wikiTitle({ id: 'Eviltwin', name: '邪恶双子' })).toBe('镜像双子');
    expect(wikiTitle({ id: 'Nodashii', name: '诺·达鲺' })).toBe('诺-达鲺');
    expect(wikiUrl({ id: 'Eviltwin', name: '邪恶双子' })).toContain(encodeURIComponent('镜像双子'));
    expect(wikiUrl({ id: 'Nodashii', name: '诺·达鲺' })).toContain(encodeURIComponent('诺-达鲺'));
  });

  it('keeps every alias key attached to a real role', () => {
    for (const id of Object.keys(WIKI_TITLE_ALIASES)) expect(roleById(id), id).toBeTruthy();
  });

  it('produces unique Chinese-title urls for all roles instead of slugifying ids', () => {
    const urls = ROLES.map(wikiUrl);
    expect(new Set(urls).size).toBe(ROLES.length);
    for (const role of ROLES) expect(wikiUrl(role)).not.toContain(role.id);
  });

  it('ships a local avatar for every role', () => {
    for (const role of ROLES) expect(existsSync(`${avatarDir}${role.id}.webp`), role.id).toBe(true);
  });

  it('ships rules or play advice for every role', () => {
    for (const role of ROLES) {
      const detail = ROLE_WIKI_DETAILS[role.id];
      expect(detail, role.id).toBeTruthy();
      if (!detail) continue;
      expect(detail.rules.length + detail.tips.length, role.id).toBeGreaterThan(0);
      for (const block of [...detail.rules, ...detail.tips]) {
        if (block.kind === 'list') expect(block.items.every(item => item.trim().length > 0), role.id).toBe(true);
        else expect(block.text.trim().length, role.id).toBeGreaterThan(0);
      }
    }
  });
});
