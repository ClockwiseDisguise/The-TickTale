import { describe, expect, it, vi } from 'vitest';
import type { AccountId } from '@ticktale/core';
import { AccountError } from '@ticktale/accounts';
import type { AdmissionOutcome, AdmissionPlugin, RegistrationSubjectRepository, SubjectDigest } from '@ticktale/accounts';
import { createInMemoryRegistrationSubjectRepository } from '@ticktale/persistence';
import { createSubjectDigest } from '../../../src/infrastructure/admission/subject-digest.js';
import { createOutboundGate, createUstcQqProofAdmissionPlugin } from '../../../src/infrastructure/admission/ustc-qq-proof.js';
import type { UstcQqProofAdmissionPluginDeps } from '../../../src/infrastructure/admission/ustc-qq-proof.js';
import type { Logger } from '../../../src/infrastructure/logger.js';

// 全部取值都是脱敏后的假数据，结构与实测页面一致。
const PROOF_CODE = '1234567890';
const OTHER_PROOF_CODE = '1234567891';
const QQ = '1000000001';
const STUDENT_ID = 'PB0000001';
/** 必须是 base64 编码的 32 字节密钥：插件会先解码再用作 HMAC 密钥。 */
const SUBJECT_KEY = Buffer.alloc(32, 7).toString('base64');
const SUBJECT_TTL_MS = 600_000;
/** 插件内把出站间隔 clamp 到站点下限；用例想断言的就是这个下限。 */
const MIN_INTERVAL_MS = 1_000;
const FAKE_NOW = 1_000_000;

type Reply = (url: string, init: RequestInit | undefined) => Response | Promise<Response>;

interface OutboundCall { readonly url: string; readonly at: number }

function proofPage(proofCode: string, studentId: string, qq: string): string {
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>QQ 证明</title></head>
<body>
<div style="font-size: 1.5em">
    <p>证明码：${proofCode}</p>
    <p>学号（或教工号）：${studentId}</p>
    <p>QQ 号：${qq}</p>
</div>
</body>
</html>`;
}

function proofCodeFromUrl(url: string): string {
  return /\/p\/(\d{10})\//.exec(url)?.[1] ?? '';
}

function htmlResponse(body: string): Response {
  return new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
}

function pageForUrl(studentId = STUDENT_ID, qq = QQ): Reply {
  return (url) => htmlResponse(proofPage(proofCodeFromUrl(url), studentId, qq));
}

function createFetchStub(reply: Reply): {
  stub: typeof fetch;
  calls: OutboundCall[];
  inits: (RequestInit | undefined)[];
} {
  const calls: OutboundCall[] = [];
  const inits: (RequestInit | undefined)[] = [];
  const stub: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push({ url, at: Date.now() });
    inits.push(init);
    return reply(url, init);
  };
  return { stub, calls, inits };
}

/** 记下仓库的每次调用，用来证明 grant 真的把生命周期委派了出去。 */
function createRecordingSubjects(): {
  subjects: RegistrationSubjectRepository;
  calls: string[];
  claims: { pluginId: string; pluginVersion: string; digest: string; now: number; ttlMs: number }[];
  binds: { id: string; accountId: AccountId; now: number }[];
} {
  const inner = createInMemoryRegistrationSubjectRepository();
  const calls: string[] = [];
  const claims: { pluginId: string; pluginVersion: string; digest: string; now: number; ttlMs: number }[] = [];
  const binds: { id: string; accountId: AccountId; now: number }[] = [];
  return {
    calls,
    claims,
    binds,
    subjects: {
      async claim(pluginId, pluginVersion, digest, now, ttlMs) {
        calls.push('claim');
        claims.push({ pluginId, pluginVersion, digest, now, ttlMs });
        return inner.claim(pluginId, pluginVersion, digest, now, ttlMs);
      },
      async bind(id, accountId, now) {
        calls.push('bind');
        binds.push({ id, accountId, now });
        await inner.bind(id, accountId, now);
      },
      async confirm(id) {
        calls.push('confirm');
        await inner.confirm(id);
      },
      async release(id) {
        calls.push('release');
        await inner.release(id);
      },
    },
  };
}

function setup(options: {
  reply?: Reply;
  /** null 表示不注入摘要密钥，模拟缺 TICKTALE_VERIFICATION_SUBJECT_KEY 的部署。 */
  digest?: SubjectDigest | null;
  outboundIntervalMs?: number;
  subjectTtlMs?: number;
  logger?: Logger;
} = {}): {
  plugin: AdmissionPlugin;
  subjects: RegistrationSubjectRepository;
  subjectCalls: string[];
  claims: { pluginId: string; pluginVersion: string; digest: string; now: number; ttlMs: number }[];
  binds: { id: string; accountId: AccountId; now: number }[];
  calls: OutboundCall[];
  inits: (RequestInit | undefined)[];
  logs: string[];
} {
  const { stub, calls, inits } = createFetchStub(options.reply ?? pageForUrl());
  const { subjects, calls: subjectCalls, claims, binds } = createRecordingSubjects();
  const logs: string[] = [];
  const logger: Logger = options.logger ?? {
    info: (message) => logs.push(message),
    warn: (message) => logs.push(message),
    error: (message) => logs.push(message),
  };
  const digest = options.digest === null ? undefined : (options.digest ?? createSubjectDigest(SUBJECT_KEY));
  const deps: UstcQqProofAdmissionPluginDeps = {
    subjects,
    fetch: stub,
    outboundIntervalMs: options.outboundIntervalMs ?? 1,
    subjectTtlMs: options.subjectTtlMs ?? SUBJECT_TTL_MS,
    logger,
    ...(digest ? { digest } : {}),
  };
  return { plugin: createUstcQqProofAdmissionPlugin(deps), subjects, subjectCalls, claims, binds, calls, inits, logs };
}

function admission(overrides: Partial<Record<'proofCode' | 'qq' | 'studentId', string>> = {}) {
  return {
    pluginId: 'ustc-qq-proof',
    credentials: { proofCode: PROOF_CODE, qq: QQ, studentId: STUDENT_ID, ...overrides },
  };
}

function context(now = 1_000) {
  return { now: () => now };
}

async function rejection(plugin: AdmissionPlugin, overrides: Partial<Record<'proofCode' | 'qq' | 'studentId', string>> = {}, now?: number) {
  return plugin.admit(admission(overrides), context(now));
}

function expectRejected(outcome: AdmissionOutcome, code: string): void {
  expect(outcome).toEqual({ status: 'rejected', code });
}

/** 只伪造时钟与定时器：等待者与超时都由它推进，间隔断言不再依赖真实毫秒。 */
function fakeClock(): void {
  vi.useFakeTimers({ now: FAKE_NOW, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
}

describe('ustc-qq-proof admission plugin', () => {
  it('admits a complete student id and delegates the grant to the subject store', async () => {
    const { plugin, subjectCalls, binds, calls } = setup();
    const outcome = await plugin.admit(admission(), context());
    if (outcome.status !== 'admitted') throw new Error('expected an admitted outcome');

    expect(calls.map((call) => call.url)).toEqual([`https://qq.ustc.life/p/${PROOF_CODE}/`]);
    expect(subjectCalls).toEqual(['claim']);

    const accountId = 'account-1' as AccountId;
    await outcome.grant.bind(accountId);
    await outcome.grant.confirm();
    // 幂等：账号写入重试或回滚重放都不能把已经绑好的行弄丢。
    await outcome.grant.bind(accountId);
    await outcome.grant.confirm();
    expect(subjectCalls).toEqual(['claim', 'bind', 'confirm', 'bind', 'confirm']);
    // bind 的窗口判定必须用与 claim 同一时钟，不能自己读墙上时间。
    expect(binds).toHaveLength(2);
    expect(binds.every((entry) => entry.now === 1_000)).toBe(true);

    await outcome.grant.release();
    expect(subjectCalls).toEqual(['claim', 'bind', 'confirm', 'bind', 'confirm', 'release']);
  });

  it('claims the subject with the plugin id, version and HMAC digest', async () => {
    const { plugin, claims } = setup();
    const outcome = await plugin.admit(admission(), context(1_234));
    expect(outcome.status).toBe('admitted');
    // 摘要是 HMAC-SHA256(key, pluginId + '\0' + subject) 的小写 hex，不含插件版本。
    expect(claims).toEqual([{
      pluginId: 'ustc-qq-proof',
      pluginVersion: '1.0.0',
      digest: createSubjectDigest(SUBJECT_KEY).compute('ustc-qq-proof', STUDENT_ID),
      now: 1_234,
      ttlMs: SUBJECT_TTL_MS,
    }]);
    expect(claims[0]?.digest).toMatch(/^[0-9a-f]{64}$/);
  });

  it('keeps a golden digest vector for a fixed key and subject', () => {
    // 独立算出的常量：base64 解码方式或 pluginId\0subject 分隔符一变就会静默重置全部学号占用。
    expect(createSubjectDigest(SUBJECT_KEY).compute('ustc-qq-proof', STUDENT_ID))
      .toBe('cbc191e7916a7d8645e61060d77145091d8178d0270bd3c3fd2ec668ff61a825');
  });

  it('rejects a masked student id on the page even when the user typed a valid one', async () => {
    const { plugin, calls, subjectCalls } = setup({ reply: pageForUrl(`${STUDENT_ID}*`) });
    // 顺序契约：完整学号判定先于一致性比对——页面证明不足时，用户填得再对也是「证明不足」。
    expectRejected(await rejection(plugin, { studentId: STUDENT_ID }), 'admission-incomplete');
    expect(calls).toHaveLength(1);
    expect(subjectCalls).toEqual([]);
  });

  it('rejects a staff number on the page even when the user typed a valid one', async () => {
    const { plugin, subjectCalls } = setup({ reply: pageForUrl('STAFF20150001') });
    expectRejected(await rejection(plugin, { studentId: STUDENT_ID }), 'admission-incomplete');
    expect(subjectCalls).toEqual([]);
  });

  it('reports a mismatch when the page is complete but the user typed a masked id', async () => {
    const { plugin, subjectCalls } = setup();
    // 反向顺序：页面完整时掩码落在「填错」这一侧，不许退回 incomplete。
    expectRejected(await rejection(plugin, { studentId: `${STUDENT_ID}*` }), 'admission-mismatch');
    expect(subjectCalls).toEqual([]);
  });

  it('rejects a QQ that does not match the proof page', async () => {
    const { plugin, subjectCalls } = setup();
    expectRejected(await rejection(plugin, { qq: '1000000002' }), 'admission-mismatch');
    expect(subjectCalls).toEqual([]);
  });

  it('rejects a student id that does not match the proof page', async () => {
    const { plugin, subjectCalls } = setup();
    expectRejected(await rejection(plugin, { studentId: 'PB0000002' }), 'admission-mismatch');
    expect(subjectCalls).toEqual([]);
  });

  it('accepts a lower-case prefix that matches the page after normalization', async () => {
    const { plugin } = setup();
    const outcome = await rejection(plugin, { studentId: '  pb0000001 ' });
    expect(outcome.status).toBe('admitted');
  });

  it('rejects a proof code that is not ten digits without going outbound', async () => {
    const { plugin, calls, subjectCalls } = setup();
    for (const proofCode of ['123456', '12345678901', 'abcdefghij', '', '1234567890x']) {
      expectRejected(await rejection(plugin, { proofCode }), 'admission-invalid');
    }
    expect(calls).toEqual([]);
    expect(subjectCalls).toEqual([]);
  });

  it('maps the site redirect for an unknown or expired code to admission-invalid', async () => {
    const { plugin, calls, inits, subjectCalls } = setup({
      reply: () => new Response(null, { status: 302, headers: { location: '/', 'set-cookie': 'messages=expired' } }),
    });
    expectRejected(await rejection(plugin), 'admission-invalid');
    // 不跟随重定向：只有一次出站。
    expect(calls).toHaveLength(1);
    // 出站形态也要钉住：跟随重定向或放宽 header 都会让「不跟随」失效。
    const init = inits[0];
    expect(init?.redirect).toBe('manual');
    expect(init?.method).toBe('GET');
    expect(new Headers(init?.headers).get('accept')).toBe('text/html');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(subjectCalls).toEqual([]);
  });

  it('treats a redirect to anywhere else as unavailable', async () => {
    const { plugin, subjectCalls } = setup({
      reply: () => new Response(null, { status: 302, headers: { location: '/maintenance' } }),
    });
    expectRejected(await rejection(plugin), 'admission-unavailable');
    expect(subjectCalls).toEqual([]);
  });

  it('maps an upstream rate limit to admission-rate-limited', async () => {
    const { plugin, subjectCalls } = setup({ reply: () => new Response('slow down', { status: 429 }) });
    expectRejected(await rejection(plugin), 'admission-rate-limited');
    expect(subjectCalls).toEqual([]);
  });

  it.each([
    ['404', () => new Response('not found', { status: 404 })],
    ['500', () => new Response('boom', { status: 500 })],
    ['302 没有 location 头', () => new Response(null, { status: 302 })],
    ['非 text/html', () => new Response(proofPage(PROOF_CODE, STUDENT_ID, QQ), { status: 200, headers: { 'content-type': 'application/json' } })],
    ['超过 64 KiB', () => htmlResponse('x'.repeat(64 * 1024 + 1))],
    ['解析不到三行', () => htmlResponse('<div>站点维护中</div>')],
    ['页面证明码与请求不一致', () => htmlResponse(proofPage(OTHER_PROOF_CODE, STUDENT_ID, QQ))],
    ['页面 QQ 不是 5–12 位数字', () => htmlResponse(proofPage(PROOF_CODE, STUDENT_ID, '1234'))],
    ['取值超过长度上限', () => htmlResponse(proofPage(PROOF_CODE, 'A'.repeat(65), QQ))],
    ['取值含控制字符', () => htmlResponse(proofPage(PROOF_CODE, `${STUDENT_ID}\u0007`, QQ))],
    // 只读到第一个 `<` 时截断值仍是合法学号形态，必须靠行尾闭合把它判成不可用。
    ['取值被内联标签截断', () => htmlResponse(proofPage(PROOF_CODE, `${STUDENT_ID}<b>173</b>`, QQ))],
  ])('treats an upstream response it cannot trust as unavailable: %s', async (_name, reply) => {
    const { plugin, subjectCalls } = setup({ reply });
    expectRejected(await rejection(plugin), 'admission-unavailable');
    expect(subjectCalls).toEqual([]);
  });

  it('treats a network failure as unavailable', async () => {
    const { plugin, subjectCalls } = setup({ reply: () => { throw new Error('ECONNRESET'); } });
    expectRejected(await rejection(plugin), 'admission-unavailable');
    expect(subjectCalls).toEqual([]);
  });

  it('treats an upstream timeout as unavailable', async () => {
    vi.useFakeTimers();
    try {
      // 出站真正发起（此时超时定时器与 abort 监听都已挂上）后再推进时钟，不靠数微任务 tick。
      let markStarted = (): void => {};
      const started = new Promise<void>((resolve) => { markStarted = resolve; });
      const hanging: Reply = (_url, init) => new Promise<Response>((_resolve, reject) => {
        markStarted();
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
      const { plugin, subjectCalls } = setup({ reply: hanging });
      const pending = plugin.admit(admission(), context());
      await started;
      await vi.advanceTimersByTimeAsync(5_000);
      expectRejected(await pending, 'admission-unavailable');
      expect(subjectCalls).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  }, 15_000);

  it('treats a response without a readable body as unavailable without reading it', async () => {
    const text = vi.fn(() => { throw new Error('the whole page must not be read into memory'); });
    const { plugin, subjectCalls } = setup({
      reply: () => {
        const response = new Response(null, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
        Object.defineProperty(response, 'text', { value: text });
        return response;
      },
    });
    expectRejected(await rejection(plugin), 'admission-unavailable');
    expect(text).not.toHaveBeenCalled();
    expect(subjectCalls).toEqual([]);
  });

  it('returns unavailable without a digest and never goes outbound', async () => {
    const { plugin, calls, subjectCalls } = setup({ digest: null });
    expectRejected(await rejection(plugin), 'admission-unavailable');
    expect(calls).toEqual([]);
    expect(subjectCalls).toEqual([]);
  });

  it('still rejects when the host logger throws', async () => {
    const throwing: Logger = {
      info() { throw new Error('logger down'); },
      warn() { throw new Error('logger down'); },
      error() { throw new Error('logger down'); },
    };
    // 拒绝路径上的日志只是审计旁路：不能把 400 变成 500。
    const rejected = setup({ logger: throwing });
    expectRejected(await rejection(rejected.plugin, { proofCode: '123456' }), 'admission-invalid');
    // 通过路径同理：claim 之后的日志失败不能留下孤儿占位行或抛错。
    const admitted = setup({ logger: throwing });
    expect((await rejection(admitted.plugin)).status).toBe('admitted');
  });

  it('rejects a second registration of the same student id instead of throwing', async () => {
    fakeClock();
    try {
      const { plugin } = setup();
      expect((await rejection(plugin)).status).toBe('admitted');
      const pending = rejection(plugin);
      await vi.advanceTimersByTimeAsync(MIN_INTERVAL_MS);
      // 冲突是 AdmissionOutcome 的一部分：只有 HTTP 宿主能兜抛错，其他宿主会漏。
      expectRejected(await pending, 'admission-already-used');
    } finally {
      vi.useRealTimers();
    }
  });

  it('lets a non-conflict claim failure surface as an error', async () => {
    const { stub } = createFetchStub(pageForUrl());
    const subjects: RegistrationSubjectRepository = {
      async claim() { throw new AccountError('invalid-configuration', 'unsafe registration subject now'); },
      async bind() {},
      async confirm() {},
      async release() {},
    };
    const plugin = createUstcQqProofAdmissionPlugin({
      subjects, digest: createSubjectDigest(SUBJECT_KEY), fetch: stub,
      outboundIntervalMs: 1, subjectTtlMs: SUBJECT_TTL_MS,
    });
    // 入参非法与存储故障不能被伪装成「该学号已注册」。
    await expect(rejection(plugin)).rejects.toMatchObject({ code: 'invalid-configuration' });
  });

  it('lets only one of two concurrent admits win', async () => {
    fakeClock();
    try {
      const { plugin } = setup();
      const pending = [
        plugin.admit(admission({ proofCode: PROOF_CODE }), context()),
        plugin.admit(admission({ proofCode: OTHER_PROOF_CODE }), context()),
      ];
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(MIN_INTERVAL_MS);
      const results = await Promise.allSettled(pending);
      const admitted = results.filter((result) => result.status === 'fulfilled' && result.value.status === 'admitted');
      const rejected = results.filter((result) => result.status === 'fulfilled' && result.value.status === 'rejected');
      expect(admitted).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect((rejected[0] as PromiseFulfilledResult<AdmissionOutcome>).value)
        .toEqual({ status: 'rejected', code: 'admission-already-used' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('takes over an expired but unconfirmed bound row', async () => {
    fakeClock();
    try {
      const { plugin, subjectCalls } = setup({ subjectTtlMs: SUBJECT_TTL_MS });
      const first = await plugin.admit(admission(), context(1_000));
      if (first.status !== 'admitted') throw new Error('expected an admitted outcome');
      // 进程在 bind 与账号写入之间崩溃留下的形态：已绑账号但窗口未清。
      await first.grant.bind('account-1' as AccountId);

      const pending = plugin.admit(admission(), context(1_000 + SUBJECT_TTL_MS));
      await vi.advanceTimersByTimeAsync(MIN_INTERVAL_MS);
      const second = await pending;
      if (second.status !== 'admitted') throw new Error('expected the expired row to be taken over');
      await second.grant.bind('account-2' as AccountId);

      // 旧 grant 认不出新行：release 不能把接管行删掉，confirm 必须抛错让上层告警。
      await first.grant.release();
      await expect(first.grant.confirm()).rejects.toMatchObject({ code: 'admission-already-used' });
      await second.grant.confirm();
      await second.grant.confirm();
      expect(subjectCalls).toEqual(['claim', 'bind', 'claim', 'bind', 'release', 'confirm', 'confirm', 'confirm']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('spaces outbound requests and rejects beyond the single waiting slot', async () => {
    fakeClock();
    try {
      const identities: Record<string, { studentId: string; qq: string }> = {
        '1234567890': { studentId: 'PB0000001', qq: '1000000001' },
        '1234567891': { studentId: 'PB0000002', qq: '1000000002' },
        '1234567892': { studentId: 'PB0000003', qq: '1000000003' },
      };
      const { plugin, calls } = setup({
        // 传入 1ms 只想确认下限生效：插件必须自己 clamp 到站点要求的 1 秒。
        outboundIntervalMs: 1,
        reply: (url) => {
          const proofCode = proofCodeFromUrl(url);
          const identity = identities[proofCode];
          return htmlResponse(proofPage(proofCode, identity?.studentId ?? '', identity?.qq ?? ''));
        },
      });
      const pending = [
        plugin.admit(admission({ proofCode: '1234567890', studentId: 'PB0000001', qq: '1000000001' }), context()),
        plugin.admit(admission({ proofCode: '1234567891', studentId: 'PB0000002', qq: '1000000002' }), context()),
        plugin.admit(admission({ proofCode: '1234567892', studentId: 'PB0000003', qq: '1000000003' }), context()),
      ];
      // 三个请求在同一个 tick 里进闸门：第一个走快路径，第二个占掉唯一等待位，第三个直接限流。
      await vi.advanceTimersByTimeAsync(0);
      expect(calls).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(MIN_INTERVAL_MS);

      const outcomes = await Promise.all(pending);
      expect(outcomes.map((outcome) => outcome.status)).toEqual(['admitted', 'admitted', 'rejected']);
      expect(outcomes[2]).toEqual({ status: 'rejected', code: 'admission-rate-limited' });
      // 被限流的第三个请求一次都没出站。
      expect(calls).toHaveLength(2);
      // 假时钟下间隔是精确值：站点要求的 1 秒下限不允许被压得更密。
      expect((calls[1]?.at ?? 0) - (calls[0]?.at ?? 0)).toBe(MIN_INTERVAL_MS);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects a queued request whose wait would exceed the bound instead of hanging', async () => {
    fakeClock();
    try {
      const { plugin, calls } = setup({ outboundIntervalMs: 10_000 });
      expect((await rejection(plugin)).status).toBe('admitted');
      const pending = rejection(plugin, { proofCode: OTHER_PROOF_CODE });
      await vi.advanceTimersByTimeAsync(0);
      expectRejected(await pending, 'admission-rate-limited');
      expect(calls).toHaveLength(1);
      // 超过等待上界的请求不挂定时器：连接与准入限流额度立刻还回去。
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never logs the proof code, QQ or student id', async () => {
    const first = setup();
    const second = setup();
    await rejection(first.plugin);
    await rejection(second.plugin, { qq: '1000000002' });
    const joined = [...first.logs, ...second.logs].join('\n');
    expect(joined).toContain('ustc-qq-proof');
    for (const secret of [PROOF_CODE, OTHER_PROOF_CODE, QQ, STUDENT_ID, 'PB0000002']) {
      expect(joined).not.toContain(secret);
    }
  });
});

describe('outbound gate', () => {
  it('never lets a fast-path request steal the slot of a queued waiter', async () => {
    fakeClock();
    try {
      let now = 0;
      const gate = createOutboundGate(MIN_INTERVAL_MS, () => now);
      expect(await gate.acquire()).toBe(true);
      const queued = gate.acquire();
      // 到期后等待者还没醒：快路径也必须让位，否则两次出站会贴在一起。
      now = 5_000;
      expect(await gate.acquire()).toBe(false);
      await vi.advanceTimersByTimeAsync(MIN_INTERVAL_MS);
      expect(await queued).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rate-limits a waiter that wakes before the interval has elapsed', async () => {
    fakeClock();
    try {
      let now = 0;
      const gate = createOutboundGate(MIN_INTERVAL_MS, () => now);
      expect(await gate.acquire()).toBe(true);
      const queued = gate.acquire();
      // 定时器抖动：提前醒来时宁可限流，也绝不为了放行破坏间隔。
      now = MIN_INTERVAL_MS - 1;
      await vi.advanceTimersByTimeAsync(MIN_INTERVAL_MS);
      expect(await queued).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses to queue a wait longer than the bound', async () => {
    fakeClock();
    try {
      let now = 0;
      const gate = createOutboundGate(10_000, () => now);
      expect(await gate.acquire()).toBe(true);
      expect(await gate.acquire()).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('clamps a misconfigured interval to the site minimum', async () => {
    fakeClock();
    try {
      const gate = createOutboundGate(1);
      expect(await gate.acquire()).toBe(true);
      let granted = false;
      const queued = gate.acquire().then((ok) => { granted = ok; });
      await vi.advanceTimersByTimeAsync(1);
      expect(granted).toBe(false);
      await vi.advanceTimersByTimeAsync(MIN_INTERVAL_MS - 1);
      expect(granted).toBe(true);
      await queued;
    } finally {
      vi.useRealTimers();
    }
  });
});
