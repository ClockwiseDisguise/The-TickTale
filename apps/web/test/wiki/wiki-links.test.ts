import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ROLES, SCRIPTS } from '../../src/shared/roles/catalog';
import { WIKI_ORIGIN, wikiSectionUrl, wikiTitle, wikiUrl as wikiSourceUrl } from '@ticktale/content/wiki-reference';
import { wikiRoleHash, wikiRoleIdFromHash, wikiScriptHash, wikiScriptIdFromHash, wikiTabFromHash, wikiTabHash, wikiUrl } from '../../src/features/wiki/wikiLinks';


describe('wiki links', () => {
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

  it('reserves tab hashes while keeping role deep links', () => {
    expect(wikiTabFromHash('#wiki/rules')).toBe('rules');
    expect(wikiTabFromHash('#wiki/details')).toBe('details');
    expect(wikiTabFromHash('#wiki/guide')).toBe('guide');
    expect(wikiTabFromHash('#wiki/Washerwoman')).toBeNull();
    expect(wikiRoleIdFromHash('#wiki/rules')).toBeNull();
    expect(wikiRoleIdFromHash('#wiki/details')).toBeNull();
    expect(wikiRoleIdFromHash('#wiki/guide')).toBeNull();
    expect(wikiRoleIdFromHash('#wiki/Washerwoman')).toBe('Washerwoman');
    expect(wikiTabHash('roles')).toBe('#wiki');
    expect(wikiTabHash('rules')).toBe('#wiki/rules');
    expect(wikiTabHash('details')).toBe('#wiki/details');
    expect(wikiTabHash('guide')).toBe('#wiki/guide');
    expect(wikiRoleHash('Washerwoman')).toBe('#wiki/Washerwoman');
  });

  it('keeps script links distinct from role and article links', () => {
    expect(wikiTabHash('scripts')).toBe('#wiki/scripts');
    expect(wikiRoleIdFromHash('#wiki/scripts')).toBeNull();
    const hash = wikiScriptHash('精选/1');
    expect(wikiTabFromHash(hash)).toBe('scripts');
    expect(wikiRoleIdFromHash(hash)).toBeNull();
    expect(wikiScriptIdFromHash(hash)).toBe('精选/1');
    expect(wikiScriptIdFromHash('#wiki/scripts/%zz')).toBeNull();
  });

  it('produces unique role-title urls, preserving explicitly untranslated role names', () => {
    const urls = ROLES.map(wikiSourceUrl);
    expect(new Set(urls).size).toBe(ROLES.length);
    for (const role of ROLES) if (wikiTitle(role) !== role.id) expect(wikiSourceUrl(role)).not.toContain(role.id);
  });
});

const avatarDir = fileURLToPath(new URL('../../../../public/char-avatar/', import.meta.url));

it('ships a local avatar for every role in the script editor and playable scripts', () => {
  const ids = new Set([...ROLES.map(role => role.id), ...SCRIPTS.flatMap(script => script.roles)]);
  for (const id of ids) expect(existsSync(avatarDir + id + '.webp'), id).toBe(true);
});
