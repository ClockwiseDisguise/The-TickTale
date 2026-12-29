// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { WikiPage } from '../../src/features/wiki/WikiPage';
import { mockScrollIntoView } from '../fixtures/browser';
import { wikiSectionUrl } from '@ticktale/content/wiki-reference';
import { wikiRoleHash, wikiRoleSectionFromHash } from '../../src/features/wiki/wikiLinks';

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Offline navigation fixture'); }));
  mockScrollIntoView();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); history.replaceState({}, '', '/'); });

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

it('jumps to a section on the first table-of-contents click without resetting scroll', async () => {
  history.replaceState({}, '', '#wiki/Investigator');
  render(<WikiPage onHome={() => {}} />);
  const scrollTo = vi.mocked(window.scrollTo);
  scrollTo.mockClear();
  const entries = history.length;
  const contents = screen.getByRole('navigation', { name: '本页目录' });
  fireEvent.click(within(contents).getByRole('link', { name: /伪装建议/ }));
  const heading = screen.getByRole('heading', { name: '伪装成调查员' });
  await waitFor(() => expect(document.activeElement).toBe(heading));
  expect(location.hash).toBe('#wiki/Investigator?section=bluff');
  expect(history.length).toBe(entries);
  expect(heading.scrollIntoView).toHaveBeenCalled();
  expect(scrollTo).not.toHaveBeenCalled();
});

it('returns to the top when browser history changes the wiki route', async () => {
  history.replaceState({}, '', '#wiki');
  history.pushState({}, '', '#wiki/Investigator');
  render(<WikiPage onHome={() => {}} />);
  const scrollTo = vi.mocked(window.scrollTo);
  scrollTo.mockClear();
  history.back();
  await screen.findByRole('heading', { name: '钟楼百科' });
  expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'instant' });
});

it('preserves role routes while encoding reading sections and safe source anchors', () => {
  expect(wikiRoleHash('Investigator')).toBe('#wiki/Investigator');
  expect(wikiRoleHash('Investigator', 'bluff')).toBe('#wiki/Investigator?section=bluff');
  expect(wikiRoleSectionFromHash('#wiki/Investigator?section=bluff')).toBe('bluff');
  expect(wikiRoleSectionFromHash('#wiki/Investigator?section=invalid')).toBeNull();
  expect(wikiRoleSectionFromHash('#wiki/rules?section=play')).toBeNull();
  expect(wikiSectionUrl({id: 'Eviltwin', name: '邪恶双子'}, '对抗镜像双子')).toBe('https://clocktower-wiki.gstonegames.com/index.php?title=' + encodeURIComponent('镜像双子') + '#' + encodeURIComponent('对抗镜像双子'));
});

it('opens Balloonist as an experimental role with repository advice and the official source', async () => {
  history.replaceState({}, '', '#wiki/Balloonist');
  render(<WikiPage onHome={() => {}} />);
  expect(screen.getByRole('heading', { name: '气球驾驶员' })).toBeTruthy();
  expect(screen.getByText('镇民 · 实验性角色')).toBeTruthy();
  expect(document.querySelector('.wiki-role-ability')?.textContent).toMatch(/每个夜晚.*角色类型.*不同/);
  expect(await within(screen.getByRole('region', { name: '规则细节' })).findByText(/相克规则/)).toBeTruthy();
  const source = screen.getByRole('link', { name: '查看中文官网原文' });
  expect(source.getAttribute('href')).toContain('https://clocktower-wiki.gstonegames.com/');
  expect(screen.queryByText('完整角色原文')).toBeNull();
});

it('opens the self-made role under the custom label without an official source link', async () => {
  history.replaceState({}, '', '#wiki/DeathRuler');
  render(<WikiPage onHome={() => {}} />);
  expect(screen.getByRole('heading', { name: '死神' })).toBeTruthy();
  expect(screen.getByText('恶魔 · 自创')).toBeTruthy();
  expect(document.querySelector('.wiki-role-ability')?.textContent).toContain('自己死亡时');
  expect(await within(screen.getByRole('region', { name: '规则细节' })).findByText(/说书人选择一名存活爪牙变成死神/)).toBeTruthy();
  expect(screen.getByText('本站自创角色，能力文本与规则由作者维护。')).toBeTruthy();
  expect(screen.queryByRole('link', { name: '查看中文官网原文' })).toBeNull();
});
