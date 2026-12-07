// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { WikiPage } from '../../src/features/wiki/WikiPage';
import { App } from '../../src/app/App';
import { profile } from '../fixtures/snapshots';
import { ROLES, roleById } from '../../src/shared/roles/catalog';
import { RoleIcon } from '../../src/shared/roles/RoleIcon';

const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const cardName = /^查看.+的百科详情$/;

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Offline wiki fixture'); }));
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() { this.setAttribute('open', ''); } });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value() { this.removeAttribute('open'); } });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('BroadcastChannel', undefined);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); sessionStorage.clear(); history.replaceState({}, '', '/'); });

function openWiki() {
  const onHome = vi.fn();
  render(<WikiPage onHome={onHome} />);
  return onHome;
}

it('keeps references to other roles inside the local wiki and supports browser history', async () => {
  openWiki();
  fireEvent.click(screen.getByRole('button', { name: '查看洗衣妇的百科详情' }));
  const link = (await screen.findAllByRole('link', { name: '图书管理员' }))[0]!;
  expect(link.getAttribute('href')).toBe('#wiki/Librarian');
  fireEvent.click(link);
  await screen.findByRole('heading', { name: '图书管理员', level: 1 });
  expect(location.hash).toBe('#wiki/Librarian');
  history.back();
  await screen.findByRole('heading', { name: '洗衣妇', level: 1 });
});

it('renders all roles grouped by category', () => {
  openWiki();
  expect(screen.getByRole('heading', { name: '钟楼百科' })).toBeTruthy();
  expect(screen.getByRole('status').textContent).toContain(String(ROLES.length));
  expect(screen.getByRole('heading', { name: /镇民/ })).toBeTruthy();
  expect(screen.getByRole('heading', { name: /外来者/ })).toBeTruthy();
  expect(screen.getByRole('heading', { name: /爪牙/ })).toBeTruthy();
  expect(screen.getByRole('heading', { name: /恶魔/ })).toBeTruthy();
  expect(screen.getAllByRole('button', { name: cardName })).toHaveLength(ROLES.length);
});

it('filters by name and folds punctuation in search', () => {
  openWiki();
  const search = screen.getByLabelText(/搜索角色/);
  fireEvent.change(search, { target: { value: '占卜' } });
  expect(screen.getByText('占卜师')).toBeTruthy();
  expect(screen.queryByText('洗衣妇')).toBeNull();
  fireEvent.change(search, { target: { value: '诺达鲺' } });
  expect(screen.getByText('诺·达鲺')).toBeTruthy();
  fireEvent.change(search, { target: { value: '' } });
  expect(screen.getAllByRole('button', { name: cardName })).toHaveLength(ROLES.length);
});

it('filters by category, combines with search and clears an empty result', () => {
  openWiki();
  fireEvent.click(screen.getByRole('button', { name: /^恶魔/ }));
  expect(screen.getByRole('button', { name: /^恶魔/ }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.queryByRole('heading', { name: /镇民/ })).toBeNull();
  expect(screen.getAllByRole('button', { name: cardName })).toHaveLength(ROLES.filter(role=>role.category==='demon').length);
  fireEvent.change(screen.getByLabelText(/搜索角色/), { target: { value: '占卜' } });
  expect(screen.getByText('没有找到匹配的角色')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '清除筛选' }));
  expect(screen.getAllByRole('button', { name: cardName })).toHaveLength(ROLES.length);
  expect((screen.getByLabelText(/搜索角色/) as HTMLInputElement).value).toBe('');
});

it('opens a role detail page with rules, tips and a safe external link', async () => {
  history.replaceState({}, '', '#wiki');
  openWiki();
  fireEvent.click(screen.getByRole('button', { name: '查看占卜师的百科详情' }));
  expect(screen.getByRole('heading', { name: '占卜师' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '规则细节' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '游玩建议' })).toBeTruthy();
  expect(screen.getByText(/每个夜晚，选择两名玩家/)).toBeTruthy();
  expect(await screen.findByText(/得到"没有恶魔"的信息/)).toBeTruthy();
  const link = screen.getByRole('link', { name: /查看社区 Wiki 原文/ });
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toContain('noopener');
  expect(link.getAttribute('rel')).toContain('noreferrer');
  expect(link.getAttribute('href')).toContain(encodeURIComponent('占卜师'));
  fireEvent.click(screen.getByRole('button', { name: '返回上一页' }));
  expect(await screen.findByRole('heading', { name: '钟楼百科' })).toBeTruthy();
  expect(location.hash).toBe('#wiki');
});

it('switches between role index, rule summary and important details tabs', async () => {
  openWiki();
  expect(screen.getByRole('tablist').className).toContain('profile-tabs');
  fireEvent.click(screen.getByRole('tab', { name: '规则概要' }));
  expect(await screen.findByRole('heading', { name: '规则概要' })).toBeTruthy();
  expect(await screen.findByText(/一局游戏的主循环/)).toBeTruthy();
  expect(screen.queryByText(/规则书中没有提及/)).toBeNull();
  expect(screen.queryByRole('link', { name: /社区 Wiki/ })).toBeNull();
  expect(location.hash).toBe('#wiki/rules');
  fireEvent.click(screen.getByRole('tab', { name: '重要细节' }));
  expect(await screen.findByRole('heading', { name: '重要细节' })).toBeTruthy();
  expect(await screen.findByText(/规则书中没有提及/)).toBeTruthy();
  expect(location.hash).toBe('#wiki/details');
  fireEvent.click(screen.getByRole('tab', { name: /角色索引/ }));
  expect(screen.getByRole('heading', { name: '钟楼百科' })).toBeTruthy();
  expect(screen.getAllByRole('button', { name: cardName })).toHaveLength(ROLES.length);
  expect(location.hash).toBe('#wiki');
});

it('restores a rule tab from a url hash', async () => {
  history.replaceState({}, '', '#wiki/details');
  openWiki();
  expect(await screen.findByRole('heading', { name: '重要细节' })).toBeTruthy();
  expect(location.hash).toBe('#wiki/details');
});

it('keeps an experimental role readable through the existing avatar error fallback', () => {
  const { container } = render(<RoleIcon role={roleById('Steward')} />);
  fireEvent.error(container.querySelector('img')!);
  expect(container.querySelector('img')).toBeNull();
  expect(container.textContent).toBe('事');
});

it('restores a role detail from a url hash', async () => {
  history.replaceState({}, '', '#wiki/Washerwoman');
  openWiki();
  expect(screen.getByRole('heading', { name: '洗衣妇' })).toBeTruthy();
  expect(await screen.findByText(/洗衣妇这个角色看起来非常强大/)).toBeTruthy();
});

it('links the evil twin to the wiki alias title', () => {
  openWiki();
  fireEvent.click(screen.getByRole('button', { name: '查看邪恶双子的百科详情' }));
  const link = screen.getByRole('link', { name: /查看社区 Wiki 原文/ });
  expect(link.getAttribute('href')).toContain(encodeURIComponent('镜像双子'));
  expect(link.getAttribute('href')).not.toContain(encodeURIComponent('邪恶双子'));
});

it('restores the wiki route after validating the login session', async () => {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/auth/me') return response({ ...profile, avatar: null });
    if (path === '/api/rooms/mine') return response({ activeRoom: null });
    throw new Error(`Unexpected request: ${path}`);
  }));
  history.replaceState({}, '', '#wiki');
  render(<App />);
  await screen.findByRole('heading', { name: '钟楼百科' }, { timeout: 5000 });
  fireEvent.click(screen.getByRole('button', { name: '返回上一页' }));
  await screen.findByRole('button', { name: /开始游戏，/ });
  expect(location.hash).toBe('#lobby');
});

it('restores a role deep link after validating the login session', async () => {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/auth/me') return response({ ...profile, avatar: null });
    if (path === '/api/rooms/mine') return response({ activeRoom: null });
    throw new Error(`Unexpected request: ${path}`);
  }));
  history.replaceState({}, '', '#wiki/Fortuneteller');
  render(<App />);
  await screen.findByRole('heading', { name: '占卜师' }, { timeout: 5000 });
  expect(location.hash).toBe('#wiki/Fortuneteller');
  fireEvent.click(screen.getByRole('button', { name: '返回上一页' }));
  await screen.findByRole('heading', { name: '钟楼百科' });
  expect(location.hash).toBe('#wiki');
});

it('opens the wiki from the lobby card', async () => {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/auth/me') return response({ ...profile, avatar: null });
    if (path === '/api/rooms/mine') return response({ activeRoom: null });
    throw new Error(`Unexpected request: ${path}`);
  }));
  history.replaceState({}, '', '#lobby');
  render(<App />);
  fireEvent.click(await screen.findByRole('tab', { name: '钟楼百科' }));
  fireEvent.click(await screen.findByRole('button', { name: '打开钟楼百科，查询角色能力与规则' }));
  await screen.findByRole('heading', { name: '钟楼百科' });
  expect(location.hash).toBe('#wiki');
});

it('sends logged-out wiki deep links to login', async () => {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/auth/me') return response({ error: { code: 'unauthenticated', message: '请登录' } }, 401);
    throw new Error(`Unexpected request: ${path}`);
  }));
  history.replaceState({}, '', '#wiki');
  render(<App />);
  await screen.findByLabelText('用户名');
  await waitFor(() => expect(location.hash).toBe('#login'));
});
