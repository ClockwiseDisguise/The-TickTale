// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { WikiPage } from '../../src/features/wiki/WikiPage';
import { sourceMetadata as ROLE_WIKI_SOURCES } from '@ticktale/content/knowledge/full';
import { wikiSectionUrl } from '@ticktale/content/wiki-reference';
import { ROLES } from '../../src/shared/roles/catalog';
import { wikiRoleHash, wikiRoleSectionFromHash } from '../../src/features/wiki/wikiLinks';

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Offline navigation fixture'); }));
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); history.replaceState({}, '', '/'); });

it('separates investigator play advice from its exact source-specific bluff reference', () => {
  const detail = ROLE_WIKI_SOURCES.Investigator!;
  expect(detail.sections.play).toBe('提示与技巧');
  expect(detail.sections.bluff).toBe('伪装成调查员');
  expect(detail.revisionId).toBeGreaterThan(0);
});

it('has a distinct source advice perspective for all 72 roles without inventing bluff sections for evil roles', () => {
  let bluffs = 0, counters = 0;
  for (const role of ROLES) {
    const detail = ROLE_WIKI_SOURCES[role.id]!;
    expect(detail.sections.play, role.id).toBe('提示与技巧');
    expect(detail.revisionId, role.id).toBeGreaterThan(0);
    const bluff = role.category === 'townsfolk' || role.category === 'outsider';
    expect(Boolean(detail.sections.bluff), role.id).toBe(bluff);
    expect(Boolean(detail.sections.counter), role.id).toBe(!bluff);
    if (bluff) bluffs++; else counters++;
  }
  expect([bluffs, counters]).toEqual([51, 21]);
});

it('renders distinct play and bluff reading sections with direct source links', () => {
  history.replaceState({}, '', '#wiki/Investigator');
  render(<WikiPage onHome={() => {}} />);
  expect(screen.getByRole('heading', { name: '游玩建议' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '伪装成调查员' })).toBeTruthy();
  const contents = screen.getByRole('navigation', { name: '本页目录' });
  expect(within(contents).getByRole('link', { name: /伪装建议/ }).getAttribute('href')).toBe('#wiki/Investigator?section=bluff');
  const source = screen.getByRole('link', { name: '查看伪装建议原文' });
  expect(source.getAttribute('href')).toContain('#' + encodeURIComponent('伪装成调查员'));
  expect(source.getAttribute('target')).toBe('_blank');
  expect(source.getAttribute('rel')).toContain('noopener');
});

it('shows counterplay for an evil role instead of fabricating a bluff heading', () => {
  history.replaceState({}, '', '#wiki/Poisoner');
  render(<WikiPage onHome={() => {}} />);
  expect(screen.getByRole('heading', { name: '对抗投毒者' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '伪装成投毒者' })).toBeNull();
  expect(screen.getByRole('link', { name: '查看对抗建议原文' }).getAttribute('href')).toContain(encodeURIComponent('对抗投毒者'));
});

it('restores a reading section from a deep link and focuses its heading', async () => {
  history.replaceState({}, '', '#wiki/Investigator?section=bluff');
  render(<WikiPage onHome={() => {}} />);
  const heading = screen.getByRole('heading', { name: '伪装成调查员' });
  await waitFor(() => expect(document.activeElement).toBe(heading));
  expect(heading.scrollIntoView).toHaveBeenCalled();
});

it('preserves role routes while encoding reading sections and safe source anchors', () => {
  expect(wikiRoleHash('Investigator')).toBe('#wiki/Investigator');
  expect(wikiRoleHash('Investigator', 'bluff')).toBe('#wiki/Investigator?section=bluff');
  expect(wikiRoleSectionFromHash('#wiki/Investigator?section=bluff')).toBe('bluff');
  expect(wikiRoleSectionFromHash('#wiki/Investigator?section=invalid')).toBeNull();
  expect(wikiRoleSectionFromHash('#wiki/rules?section=play')).toBeNull();
  expect(wikiSectionUrl({id: 'Eviltwin', name: '邪恶双子'}, '对抗镜像双子')).toBe('https://clocktower-wiki.gstonegames.com/index.php?title=' + encodeURIComponent('镜像双子') + '#' + encodeURIComponent('对抗镜像双子'));
});
