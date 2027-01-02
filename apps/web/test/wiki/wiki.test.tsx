// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { WikiPage } from '../../src/features/wiki/WikiPage';
import { mockDialogMethods } from '../fixtures/dialog';
import { App } from '../../src/app/App';
import { profile } from '../fixtures/snapshots';
import { ROLES, roleById, WIKI_SCRIPTS } from '../../src/shared/roles/catalog';
import { RoleIcon } from '../../src/shared/roles/RoleIcon';

const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const cardName = /^查看.+的百科详情$/;

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Offline wiki fixture'); }));
  mockDialogMethods();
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

it('returns to the previous role page with the back button after following a role reference', async () => {
  openWiki();
  fireEvent.click(screen.getByRole('button', { name: '查看洗衣妇的百科详情' }));
  const link = (await screen.findAllByRole('link', { name: '图书管理员' }))[0]!;
  fireEvent.click(link);
  await screen.findByRole('heading', { name: '图书管理员', level: 1 });
  fireEvent.click(screen.getByRole('button', { name: '返回上一页' }));
  await screen.findByRole('heading', { name: '洗衣妇', level: 1 });
  expect(location.hash).toBe('#wiki/Washerwoman');
});

it('filters by name and folds punctuation in search', () => {
  openWiki();
  const search = screen.getByLabelText(/搜索角色/);
  fireEvent.change(search, { target: { value: '占卜' } });
  expect(screen.getByText('占卜师')).toBeTruthy();
  expect(screen.queryByText('洗衣妇')).toBeNull();
  fireEvent.change(search, { target: { value: '诺达鲺' } });
  expect(screen.getByText('诺·达鲺')).toBeTruthy();
  fireEvent.change(search, { target: { value: 'Mr Misfortune' } });
  expect(screen.getByRole('button', { name: '查看煞星的百科详情' }).textContent).toContain('华灯初上');
  expect(screen.getAllByRole('button', { name: cardName })).toHaveLength(1);
  fireEvent.change(search, { target: { value: '' } });
  expect(screen.getAllByRole('button', { name: cardName })).toHaveLength(ROLES.length);
});

it('finds both Huadeng seasons and opens the pinned summary by its English name', async () => {
  openWiki();
  const search = screen.getByLabelText(/搜索角色/);
  fireEvent.change(search, { target: { value: '华灯初上' } });
  expect(screen.getByRole('button', { name: '查看店小二的百科详情' }).textContent).toContain('华灯初上');
  expect(screen.getByRole('button', { name: '查看熊孩子的百科详情' }).getAttribute('data-category')).toBe('townsfolk');
  expect(screen.queryByText('知府')).toBeNull();
  fireEvent.change(search, { target: { value: 'prefect' } });
  const prefect = screen.getByRole('button', { name: '查看知府的百科详情' });
  expect(prefect.textContent).toContain('山雨欲来');
  expect(prefect.querySelector('img')?.getAttribute('src')).toBe('/char-avatar/Zhifu.webp');
  fireEvent.click(prefect);
  expect(location.hash).toBe('#wiki/Zhifu');
  expect(screen.getByText('镇民 · 山雨欲来')).toBeTruthy();
  expect(screen.getByRole('link', { name: /查看中文官网原文/ }).getAttribute('href')).toContain('&oldid=6449');
  expect(await screen.findByText('本节暂未收录正文。')).toBeTruthy();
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
  for (const category of ['镇民', '外来者', '爪牙', '恶魔']) {
    expect(screen.getByRole('heading', { name: new RegExp(category) })).toBeTruthy();
  }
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
  const link = screen.getByRole('link', { name: /查看中文官网原文/ });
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
  fireEvent.click(screen.getByRole('tab', { name: '用户手册' }));
  expect(await screen.findByRole('heading', { name: '用户手册' })).toBeTruthy();
  expect(await screen.findByText(/本文可能不是最新，请以当前网页为准/)).toBeTruthy();
  expect(screen.getByRole('navigation', { name: '本页目录' }).textContent).toContain('1. 进入本站');
  expect(screen.getByRole('navigation', { name: '本页目录' }).textContent).not.toContain('1.1 账号登录');
  expect(screen.queryByRole('link', { name: /社区 Wiki/ })).toBeNull();
  expect(location.hash).toBe('#wiki/guide');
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

it('restores the user guide tab from a url hash', async () => {
  history.replaceState({}, '', '#wiki/guide');
  openWiki();
  expect(await screen.findByRole('heading', { name: '用户手册' })).toBeTruthy();
  expect(await screen.findByText(/本文可能不是最新，请以当前网页为准/)).toBeTruthy();
  expect(location.hash).toBe('#wiki/guide');
});

it('links standalone readers to the main app for role suggestions', () => {
  render(<WikiPage offline />);
  expect(screen.getByText('去反馈广场建议添加角色').getAttribute('href')).toBe('/#feedback/role');
});

it('reads a script and follows role links back to the script and index offline', async () => {
  render(<WikiPage offline />);
  fireEvent.click(screen.getByRole('tab', { name: /剧本图鉴/ }));
  expect(location.hash).toBe('#wiki/scripts');
  expect(screen.queryByRole('button', { name: /收藏/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查看暗流涌动的剧本详情' }));
  expect(screen.getByRole('heading', { name: '暗流涌动', level: 1 })).toBeTruthy();
  expect(location.hash).toBe('#wiki/scripts/tb');
  expect((await screen.findByRole('list', { name: '首夜行动顺序' }, { timeout: 5000 })).textContent).toContain('洗衣妇');
  expect(screen.getByRole('list', { name: '其他夜晚行动顺序' }).textContent).toContain('小恶魔');
  fireEvent.click(screen.getByRole('button', { name: /^洗衣妇：/ }));
  expect(location.hash).toBe('#wiki/Washerwoman');
  fireEvent.click(screen.getByRole('button', { name: '返回上一页' }));
  await screen.findByRole('heading', { name: '暗流涌动', level: 1 });
  history.back();
  await screen.findByRole('tab', { name: /剧本图鉴/, selected: true });
  expect(location.hash).toBe('#wiki/scripts');
  expect(fetch).not.toHaveBeenCalled();
});

it('saves favorites from the index and removes a previously pinned favorite in one click from its preview', async () => {
  const saves: unknown[] = [];
  vi.stubGlobal('fetch', vi.fn(async (path: string, options: RequestInit) => {
    if (path !== '/api/scripts/preferences') throw new Error(`Unexpected request: ${path}`);
    if (options.method === 'GET') return response({ favorites: ['afff'], pinned: ['afff'] });
    if (options.method !== 'PUT') throw new Error(`Unexpected method: ${options.method}`);
    const { previous, ...body } = JSON.parse(String(options.body));
    expect(previous).toEqual(saves.at(-1) ?? { favorites: ['afff'], pinned: ['afff'] });
    saves.push(body);
    return response(body);
  }));
  history.replaceState({}, '', '#wiki/scripts');
  openWiki();
  fireEvent.click(await screen.findByRole('button', { name: '收藏暗流涌动' }));
  await screen.findByRole('button', { name: '取消收藏暗流涌动' });
  expect(location.hash).toBe('#wiki/scripts');
  expect(saves).toEqual([{ favorites: ['afff', 'tb'], pinned: ['afff'] }]);
  fireEvent.click(screen.getByRole('button', { name: '查看愚者欢宴的剧本详情' }));
  expect(await screen.findByText('异端分子与男爵至多一者在场。', {}, { timeout: 5000 })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '取消收藏愚者欢宴' }));
  expect(screen.queryByRole('dialog', { name: '取消收藏' })).toBeNull();
  await screen.findByRole('button', { name: '收藏愚者欢宴' });
  expect(saves.at(-1)).toEqual({ favorites: ['tb'], pinned: [] });
});

it('keeps previews read-only and opens catalogued roles from their script', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => response({ favorites: [], pinned: [] })));
  const partial = WIKI_SCRIPTS.find(script => script.name === '窃窃私语')!;
  history.replaceState({}, '', `#wiki/scripts/${partial.id}`);
  openWiki();
  const amnesiac = await screen.findByRole('button', { name: /^失忆者：/ }, { timeout: 5000 });
  expect(amnesiac.hasAttribute('disabled')).toBe(false);
  expect(screen.queryByRole('button', { name: /收藏/ })).toBeNull();
  expect(screen.getByRole('link', { name: '查看剧本来源' }).getAttribute('href')).toBe(partial.source);
  fireEvent.click(screen.getByRole('button', { name: '返回上一页' }));
  expect(location.hash).toBe('#wiki/scripts');
  expect(screen.queryByRole('button', { name: '收藏游园惊梦' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查看游园惊梦的剧本详情' }));
  await screen.findByRole('heading', { name: '游园惊梦', level: 1 });
  expect(screen.getByText(/7–15 人/)).toBeTruthy();
  expect(screen.queryByText(/当前版本暂不支持/)).toBeNull();
  const riot = screen.getByRole('button', { name: /^暴乱：/ });
  expect(riot.hasAttribute('disabled')).toBe(false);
  expect(riot.querySelector('img')?.getAttribute('src')).toBe('/char-avatar/Riot.webp');
  for (const id of ['Amnesiac', 'Atheist']) {
    const role = roleById(id)!;
    const button = await screen.findByRole('button', { name: `${role.name}：${role.text}` }, { timeout: 5000 });
    expect(button.hasAttribute('disabled')).toBe(false);
    expect(button.querySelector('img')?.getAttribute('src')).toBe(`/char-avatar/${id}.webp`);
  }
  expect(screen.getByRole('button', { name: '骑士：在你的首个夜晚，你会得知两名非恶魔玩家。' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '事务官：在你的首个夜晚，你会得知一名善良玩家。' })).toBeTruthy();
  expect(screen.getByRole('list', { name: '首夜行动顺序' }).textContent).toContain('骑士');
  fireEvent.click(screen.getByRole('button', { name: /^无神论者：/ }));
  expect(await screen.findByRole('heading', { name: '无神论者', level: 1 })).toBeTruthy();
  expect(screen.getByRole('link', { name: '查看英文官网原文' }).getAttribute('href')).toContain('Atheist&oldid=3585');
  expect(await screen.findByText(/只有真正发出无神论者才会移除全部爪牙和恶魔/)).toBeTruthy();
});

it('keeps an experimental role readable through the existing avatar error fallback', () => {
  const { container } = render(<RoleIcon role={roleById('Steward')} />);
  fireEvent.error(container.querySelector('img')!);
  expect(container.querySelector('img')).toBeNull();
  expect(container.textContent).toBe('事');
});

it('reads Tomb and Haunted House role lists from BWiki', async () => {
  const cases = [
    {
      id: 'tomb', title: '无名之墓',
      source: 'https://wiki.biligame.com/bloodontheclocktower/%E6%97%A0%E5%90%8D%E4%B9%8B%E5%A2%93',
      note: '当前版本暂不支持失眠者、参议员，仅供预览。',
      missing: ['失眠者', '参议员'], present: [/^食人族：/, /^狂热者：/],
    },
    {
      id: 'haunted-house', title: '凶宅魅影',
      source: 'https://wiki.biligame.com/bloodontheclocktower/%E5%87%B6%E5%AE%85%E9%AD%85%E5%BD%B1',
      note: '当前版本暂不支持内奸、养蜂人、学者、低语者，仅供预览。',
      missing: ['内奸', '养蜂人', '学者', '低语者'], present: [/^半兽人：/],
    },
  ];
  for (const entry of cases) {
    history.replaceState({}, '', `#wiki/scripts/${entry.id}`);
    const view = render(<WikiPage />);
    await screen.findByRole('heading', { name: entry.title, level: 1 });
    expect(screen.getByRole('link', { name: '查看剧本来源' }).getAttribute('href')).toBe(entry.source);
    expect(screen.getByText(entry.note)).toBeTruthy();
    for (const name of entry.missing) {
      const missing = await screen.findByRole('button', { name: `${name}：当前版本未收录此角色。` }, { timeout: 5000 });
      expect(missing.hasAttribute('disabled')).toBe(true);
    }
    for (const name of entry.present) {
      expect(screen.getByRole('button', { name }).hasAttribute('disabled')).toBe(false);
    }
    view.unmount();
  }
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
  await screen.findByRole('button', { name: /打开线下说书/ });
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

it('opens wiki deep links directly without an account', async () => {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    if (path === '/api/auth/me') return response({ error: { code: 'unauthenticated', message: '请登录' } }, 401);
    throw new Error(`Unexpected request: ${path}`);
  }));
  history.replaceState({}, '', '#wiki/Fortuneteller');
  render(<App />);
  await screen.findByRole('heading', { name: '占卜师' });
  expect(screen.getByRole('button', { name: '游客，个人菜单' })).toBeTruthy();
  expect(location.hash).toBe('#wiki/Fortuneteller');
});

it('links the evil twin to the wiki alias title', () => {
  openWiki();
  fireEvent.click(screen.getByRole('button', { name: '查看邪恶双子的百科详情' }));
  const link = screen.getByRole('link', { name: /查看中文官网原文/ });
  expect(link.getAttribute('href')).toContain(encodeURIComponent('镜像双子'));
  expect(link.getAttribute('href')).not.toContain(encodeURIComponent('邪恶双子'));
});
