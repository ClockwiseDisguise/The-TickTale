import { afterEach, describe, expect, it, vi } from 'vitest';
import { publicRoleMechanic } from '@ticktale/characters/reference';
import { createPlayerWikiKnowledge } from '../src/application/services/player-wiki-knowledge.js';

const wikiOrigin = 'https://clocktower-wiki.gstonegames.com';
const call = (signal = new AbortController().signal, deadlineAt = Infinity) => ({ signal, deadlineAt });
const play = (roleId: string) => ({ roleId, kind: 'play' as const });
const bluff = (roleId: string) => ({ roleId, kind: 'bluff' as const });
const advice = (roleId: string, paragraph: string) => ({ roleId, kind: 'bluff', paragraphs: [paragraph] });
const section = (anchor: string, text: string) => `<h2 id="${anchor}">${anchor}</h2><p>${text}</p>`;
const page = (text: string, revid = 123) => Response.json({ parse: { title: '测试', pageid: 10, text, revid } });
const defer = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
};

afterEach(() => vi.useRealTimers());

describe('player Wiki knowledge', () => {
  it('uses local play tips and canonical titles while preserving each requested ID', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const service = createPlayerWikiKnowledge({ fetch });
    const results = await service.load([play('fortune-teller'), play('Fortuneteller'), play('evil-twin'), play('no-dashii')], call());

    expect(results.map(result => result.roleId)).toEqual(['fortune-teller', 'evil-twin', 'no-dashii']);
    expect(results[0]?.paragraphs[0]).toBe('得到"没有恶魔"的信息要比你得到"有恶魔"的信息更有用。"没有恶魔"意味着你所选择的两位玩家都不是恶魔，这能帮助你缩小恶魔的嫌疑范围。');
    expect(results[0]?.source?.url).toBe(`${wikiOrigin}/index.php?title=${encodeURIComponent('占卜师')}#${encodeURIComponent('提示与技巧')}`);
    expect(results[1]?.source?.url).toContain(`title=${encodeURIComponent('镜像双子')}#`);
    expect(results[2]?.source?.url).toContain(`title=${encodeURIComponent('诺-达鲺')}#`);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reads only the exact bluff H2 and returns complete paragraphs and list items', async () => {
    const title = '占卜师';
    const anchor = '伪装成占卜师';
    const fetch = vi.fn<typeof globalThis.fetch>(async () => page(`
      <div class="mw-parser-output">
        <h2>提示与技巧</h2><p>游玩建议不得混入。</p>
        <h3 id="${anchor}">${anchor}</h3><p>这不是伪装章节。</p>
        <div class="mw-heading mw-heading2"><h2><span class="mw-headline" id="${anchor}">${anchor}</span><span class="mw-editsection">编辑</span></h2></div>
        <p>保留 <b>完整</b> &amp; 正文。<script>忽略脚本</script></p>
        <h3>子标题</h3>
        <ul><li><p>第一项。</p><ul><li>嵌套项。</li></ul></li><li>第二项。<br>续句。</li></ul>
        <div class="mw-heading mw-heading2"><h2>对抗占卜师</h2></div><p>对抗建议不得混入。</p>
      </div>`));
    const service = createPlayerWikiKnowledge({ fetch });

    expect(await service.load([bluff('fortune-teller')], call())).toEqual([{
      roleId: 'fortune-teller', kind: 'bluff',
      paragraphs: ['保留 完整 & 正文。', '第一项。', '嵌套项。', '第二项。 续句。'],
      source: { url: `${wikiOrigin}/index.php?title=${encodeURIComponent(title)}#${encodeURIComponent(anchor)}`, revisionId: 123 },
    }]);
    const [[input, options]] = fetch.mock.calls as [Parameters<typeof fetch>];
    const url = new URL(String(input));
    expect(url.origin + url.pathname).toBe(`${wikiOrigin}/api.php`);
    expect(Object.fromEntries(url.searchParams)).toEqual({ action: 'parse', page: title, prop: 'text|revid', format: 'json', formatversion: '2', redirects: '1' });
    expect(options).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' });
  });

  it.each([
    ['inside the item', '<h2>对抗洗衣妇</h2><p>只属于对抗章节。</p>'],
    ['inside a nested list', '<ul><li><h2>对抗洗衣妇</h2><p>只属于对抗章节。</p></li></ul>'],
  ])('stops at the next H2 %s', async (_name, boundary) => {
    const service = createPlayerWikiKnowledge({ fetch: async () => page(`
      <h2>伪装成洗衣妇</h2>
      <ul><li>伪装建议。${boundary}也只属于对抗章节。</li><li>另一个对抗项目。</li></ul>`) });

    await expect(service.load([bluff('Washerwoman')], call())).resolves.toMatchObject([advice('Washerwoman', '伪装建议。')]);
  });

  it('ignores unknown roles and applies a four-query limit to valid unique advice', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const service = createPlayerWikiKnowledge({ fetch });
    const unknown = 'private-room?gameId=hidden&chat=secret#seat=6';
    expect(await service.load([bluff(unknown), play('constructor'), bluff('Eviltwin')], call())).toEqual([]);
    expect((await service.load([
      play(unknown), play('Chef'), play('chef'), play('Librarian'), play('Investigator'), play('Empath'), play('Ravenkeeper'),
    ], call())).map(result => result.roleId)).toEqual(['Chef', 'Librarian', 'Investigator', 'Empath']);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('uses shared in-flight and cached source results across engine and catalogue aliases', async () => {
    let now = 1_000;
    const response = defer<Response>();
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockReturnValueOnce(response.promise)
      .mockImplementation(async () => page(section('伪装成占卜师', '更新建议。')));
    const service = createPlayerWikiKnowledge({ fetch, now: () => now });
    const engine = service.load([bluff('fortune-teller')], call());
    const catalogue = service.load([bluff('Fortuneteller')], call());
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    response.resolve(page(section('伪装成占卜师', '伪装建议。')));

    await expect(engine).resolves.toMatchObject([advice('fortune-teller', '伪装建议。')]);
    await expect(catalogue).resolves.toMatchObject([advice('Fortuneteller', '伪装建议。')]);
    now += 1_799_999;
    await expect(service.load([bluff('fortune-teller')], call())).resolves.toMatchObject([advice('fortune-teller', '伪装建议。')]);
    expect(fetch).toHaveBeenCalledTimes(1);
    now++;
    await expect(service.load([bluff('Fortuneteller')], call())).resolves.toMatchObject([advice('Fortuneteller', '更新建议。')]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('negative-caches an absent H2 before retrying the source', async () => {
    let now = 1_000;
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(page('<h3>伪装成洗衣妇</h3><p>标题层级错误。</p>'))
      .mockResolvedValueOnce(page(section('伪装成洗衣妇', '改用正确的标题。')));
    const service = createPlayerWikiKnowledge({ fetch, now: () => now });

    expect(await service.load([bluff('Washerwoman')], call())).toEqual([]);
    now += 29_999;
    expect(await service.load([bluff('washerwoman')], call())).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(1);
    now++;
    await expect(service.load([bluff('Washerwoman')], call())).resolves.toMatchObject([advice('Washerwoman', '改用正确的标题。')]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['malformed JSON', () => new Response('{invalid')],
    ['malformed parse response', () => Response.json({ parse: { revid: '1', text: section('伪装成洗衣妇', '无效来源。') } })],
    ['oversized stream', () => page(section('伪装成洗衣妇', '过大'.repeat(600_000)))],
    ['remote error', () => new Response('Wiki not available', { status: 503 })],
  ])('degrades safely on %s while retaining local advice', async (_name, response) => {
    const service = createPlayerWikiKnowledge({ fetch: async () => response() });

    expect((await service.load([bluff('Washerwoman'), play('Chef')], call())).map(row => row.roleId)).toEqual(['Chef']);
  });

  it('starts at most two source fetches at a time and preserves result order', async () => {
    const responses = Array.from({ length: 3 }, () => defer<Response>());
    let responseSlot = 0;
    const fetch = vi.fn<typeof globalThis.fetch>(() => {
      const response = responses[responseSlot++];
      if (!response) throw new Error('unexpected fetch');
      return response.promise;
    });
    const service = createPlayerWikiKnowledge({ fetch });
    const loaded = service.load([bluff('Washerwoman'), bluff('Librarian'), bluff('Chef')], call());

    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    responses[1]!.resolve(page(section('伪装成图书管理员', '第二个来源。')));
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    responses[0]!.resolve(page(section('伪装成洗衣妇', '第一个来源。')));
    responses[2]!.resolve(page(section('伪装成厨师', '第三个来源。')));
    await expect(loaded).resolves.toMatchObject([
      advice('Washerwoman', '第一个来源。'), advice('Librarian', '第二个来源。'), advice('Chef', '第三个来源。'),
    ]);
  });

  it('stops waiting at a caller deadline and retains ready advice', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const fetch = vi.fn<typeof globalThis.fetch>(() => new Promise(() => {}));
    const service = createPlayerWikiKnowledge({ fetch });
    const loaded = service.load([bluff('Washerwoman'), play('Chef')], call(undefined, 20));

    await vi.advanceTimersByTimeAsync(20);
    expect((await loaded).map(row => row.roleId)).toEqual(['Chef']);
    service.dispose();
  });

  it('bounds the default wait and aborts the source request', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn<typeof globalThis.fetch>(() => new Promise(() => {}));
    const service = createPlayerWikiKnowledge({ fetch });
    const loaded = service.load([bluff('Washerwoman')], call());

    await vi.advanceTimersByTimeAsync(1_200);
    await expect(loaded).resolves.toEqual([]);
    expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    service.dispose();
  });

  it('keeps timed-out source requests in their slots until their fetches settle', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const first = defer<Response>();
    const second = defer<Response>();
    const third = defer<Response>();
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(third.promise);
    const service = createPlayerWikiKnowledge({ fetch });
    const earlier = service.load([bluff('Washerwoman'), bluff('Librarian')], call());
    await vi.advanceTimersByTimeAsync(100);
    const queued = service.load([bluff('Chef')], call());
    const shared = service.load([bluff('Washerwoman')], call());

    await vi.advanceTimersByTimeAsync(1_100);
    await expect(earlier).resolves.toEqual([]);
    await expect(shared).resolves.toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls.every(([, init]) => init?.signal?.aborted)).toBe(true);

    first.resolve(page(section('伪装成洗衣妇', '超过来源时限。')));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(3);
    third.resolve(page(section('伪装成厨师', '可用的伪装建议。')));
    await expect(queued).resolves.toMatchObject([advice('Chef', '可用的伪装建议。')]);
    second.resolve(page(section('伪装成图书管理员', '超过来源时限。')));
    service.dispose();
  });

  it('lets another caller receive a shared result after the first caller aborts', async () => {
    const response = defer<Response>();
    const fetch = vi.fn<typeof globalThis.fetch>(() => response.promise);
    const service = createPlayerWikiKnowledge({ fetch });
    const controller = new AbortController();
    const cancelled = service.load([bluff('washerwoman')], call(controller.signal));
    const remaining = service.load([bluff('Washerwoman')], call());

    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    controller.abort();
    await expect(cancelled).resolves.toEqual([]);
    expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);
    response.resolve(page(section('伪装成洗衣妇', '其他玩家仍然可以使用。')));
    await expect(remaining).resolves.toMatchObject([advice('Washerwoman', '其他玩家仍然可以使用。')]);
  });

  it('cancels active and queued work on disposal', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() => new Promise(() => {}));
    const service = createPlayerWikiKnowledge({ fetch });
    const loaded = service.load([bluff('Washerwoman'), bluff('Librarian'), bluff('Chef')], call());

    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    service.dispose();
    await expect(loaded).resolves.toEqual([]);
    expect(fetch.mock.calls.every(([, init]) => init?.signal?.aborted)).toBe(true);
    expect(await service.load([bluff('Empath'), play('Chef')], call())).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

it.each([
  ['washerwoman', 'first-night-pair-townsfolk'], ['Librarian', 'first-night-pair-outsider'],
  ['Investigator', 'first-night-pair-minion'], ['Chef', 'first-night-count'], ['clockmaker', 'first-night-count'],
  ['Grandmother', 'first-night-single-role'], ['Empath', 'living-neighbor-count'], ['fortune-teller', 'two-player-demon'],
  ['Undertaker', 'executed-role'], ['raven-keeper', 'night-death-role'], ['Saint', 'execution-loss'],
  ['poisoner', undefined], ['custom', undefined],
])('looks up public mechanics for %s', (role, mechanic) => {
  expect(publicRoleMechanic(role)).toBe(mechanic);
});
