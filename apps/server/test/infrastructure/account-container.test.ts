import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { AdmissionPlugin, AdmissionRequest } from '@ticktale/accounts';
import { createAccountContainer } from '../../src/infrastructure/account-container.js';
import { readServerConfig } from '../../src/infrastructure/env.js';
import type { Logger } from '../../src/infrastructure/logger.js';

// 全部取值都是脱敏后的假数据，结构与实测页面一致。
const PROOF_CODE = '1234567890';
const QQ = '1000000001';
const STUDENT_ID = 'PB0000001';
const SUBJECT_KEY = Buffer.alloc(32, 7).toString('base64');
const NOW = 1_000;

const request: AdmissionRequest = {
  pluginId: 'ustc-qq-proof',
  credentials: { proofCode: PROOF_CODE, qq: QQ, studentId: STUDENT_ID },
};
const context = { now: () => NOW };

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

/** 记录出站请求；不注入 fetch 的装配路径会走 globalThis.fetch，因此这里替换全局实现。 */
function stubFetch(): { calls: string[] } {
  const calls: string[] = [];
  const stub: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    return htmlResponse(proofPage(proofCodeFromUrl(url), STUDENT_ID, QQ));
  };
  vi.stubGlobal('fetch', stub);
  return { calls };
}

function recordingLogger(): { logger: Logger; warnings: string[] } {
  const warnings: string[] = [];
  return {
    warnings,
    logger: {
      info() {},
      warn: (message) => { warnings.push(message); },
      error() {},
    },
  };
}

async function resolveUstc(container: Awaited<ReturnType<typeof createAccountContainer>>): Promise<AdmissionPlugin> {
  const plugin = await container.admissions.resolve('ustc-qq-proof');
  if (!plugin) throw new Error('ustc-qq-proof was not assembled into the container');
  return plugin;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('account container admission composition', () => {
  it('fails startup when the whitelist contains an unknown plugin id', async () => {
    const { logger } = recordingLogger();
    // 拼错必须启动失败：否则会静默少一条注册通道。
    await expect(createAccountContainer(readServerConfig({
      TICKTALE_STORAGE: 'memory',
      TICKTALE_REGISTRATION_PLUGINS: 'open,ustc-qq-prooof',
    }), logger, { now: () => NOW })).rejects.toMatchObject({
      name: 'ConfigurationError',
      message: expect.stringContaining('ustc-qq-prooof'),
    });
  });

  it('keeps the USTC plugin assembled but unavailable when the subject key is missing', async () => {
    const { logger, warnings } = recordingLogger();
    const { calls } = stubFetch();
    const container = await createAccountContainer(readServerConfig({
      TICKTALE_STORAGE: 'memory',
      TICKTALE_REGISTRATION_PLUGINS: 'ustc-qq-proof',
    }), logger, { now: () => NOW });
    try {
      const plugin = await resolveUstc(container);
      // 缺密钥不能改成启动失败，也不能让插件消失：白名单拼错仍要在启动时暴露。
      expect(await plugin.admit(request, context)).toEqual({ status: 'rejected', code: 'admission-unavailable' });
      // 不降级为明文或无盐摘要，也就不该有出站请求。
      expect(calls).toEqual([]);
      expect(warnings.some((message) => message.includes('TICKTALE_VERIFICATION_SUBJECT_KEY') && message.includes('503')))
        .toBe(true);
    } finally {
      await container.close();
    }
  });

  it('does not warn about the missing key when the whitelist never enables USTC', async () => {
    const { logger, warnings } = recordingLogger();
    const container = await createAccountContainer(readServerConfig({
      TICKTALE_STORAGE: 'memory',
      TICKTALE_REGISTRATION_PLUGINS: 'invitation-code',
    }), logger, { now: () => NOW, skipAdmissionWarning: true });
    try {
      expect(await container.admissions.resolve('ustc-qq-proof')).toBeUndefined();
      expect(warnings.some((message) => message.includes('TICKTALE_VERIFICATION_SUBJECT_KEY'))).toBe(false);
    } finally {
      await container.close();
    }
  });

  it('admits through the USTC plugin with a valid subject key on memory storage', async () => {
    const { logger, warnings } = recordingLogger();
    const { calls } = stubFetch();
    const container = await createAccountContainer(readServerConfig({
      TICKTALE_STORAGE: 'memory',
      TICKTALE_REGISTRATION_PLUGINS: 'ustc-qq-proof',
      TICKTALE_VERIFICATION_SUBJECT_KEY: SUBJECT_KEY,
    }), logger, { now: () => NOW });
    try {
      const plugin = await resolveUstc(container);
      expect((await plugin.admit(request, context)).status).toBe('admitted');
      expect(calls).toEqual([`https://qq.ustc.life/p/${PROOF_CODE}/`]);
      expect(warnings.some((message) => message.includes('TICKTALE_VERIFICATION_SUBJECT_KEY'))).toBe(false);
    } finally {
      await container.close();
    }
  });

  it('rejects a second registration of the same student id on memory storage', async () => {
    const { logger } = recordingLogger();
    stubFetch();
    const container = await createAccountContainer(readServerConfig({
      TICKTALE_STORAGE: 'memory',
      TICKTALE_REGISTRATION_PLUGINS: 'ustc-qq-proof',
      TICKTALE_VERIFICATION_SUBJECT_KEY: SUBJECT_KEY,
    }), logger, { now: () => NOW });
    try {
      const plugin = await resolveUstc(container);
      expect((await plugin.admit(request, context)).status).toBe('admitted');
      expect(await plugin.admit(request, context)).toEqual({ status: 'rejected', code: 'admission-already-used' });
    } finally {
      await container.close();
    }
  });

  it('leaves no occupied subject without a key and blocks a repeat on pglite storage', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ticktale-admission-container-'));
    try {
      const missing = recordingLogger();
      const unused = stubFetch();
      const first = await createAccountContainer(readServerConfig({
        TICKTALE_STORAGE: 'pglite',
        TICKTALE_PGLITE_DATA_DIR: dir,
        TICKTALE_REGISTRATION_PLUGINS: 'ustc-qq-proof',
      }), missing.logger, { now: () => NOW });
      try {
        const plugin = await resolveUstc(first);
        expect(await plugin.admit(request, context)).toEqual({ status: 'rejected', code: 'admission-unavailable' });
        expect(unused.calls).toEqual([]);
        expect(missing.warnings.some((message) => message.includes('TICKTALE_VERIFICATION_SUBJECT_KEY'))).toBe(true);
      } finally {
        await first.close();
      }

      const present = recordingLogger();
      const { calls } = stubFetch();
      const second = await createAccountContainer(readServerConfig({
        TICKTALE_STORAGE: 'pglite',
        TICKTALE_PGLITE_DATA_DIR: dir,
        TICKTALE_REGISTRATION_PLUGINS: 'ustc-qq-proof',
        TICKTALE_VERIFICATION_SUBJECT_KEY: SUBJECT_KEY,
      }), present.logger, { now: () => NOW });
      try {
        const plugin = await resolveUstc(second);
        // 缺密钥的那次没有 claim 任何 subject：同一个学号在这份库里仍然可以注册。
        expect((await plugin.admit(request, context)).status).toBe('admitted');
        expect(calls).toHaveLength(1);
        expect(await plugin.admit(request, context)).toEqual({ status: 'rejected', code: 'admission-already-used' });
      } finally {
        await second.close();
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

const DATABASE_URL = process.env.TICKTALE_TEST_DATABASE_URL;
const REDIS_URL = process.env.TICKTALE_TEST_REDIS_URL;

// database 分支需要外部 PostgreSQL 与 Redis；没有注入连接串时整条跳过。
describe.skipIf(!DATABASE_URL || !REDIS_URL)('account container admission composition on database storage', () => {
  it('rejects a second registration of the same student id', async () => {
    const { logger } = recordingLogger();
    stubFetch();
    const container = await createAccountContainer(readServerConfig({
      TICKTALE_STORAGE: 'database',
      DATABASE_URL,
      REDIS_URL,
      TICKTALE_MIGRATE_ON_START: 'true',
      TICKTALE_REGISTRATION_PLUGINS: 'ustc-qq-proof',
      TICKTALE_VERIFICATION_SUBJECT_KEY: SUBJECT_KEY,
      // 用例内的节流等待只影响耗时，保持下限即可。
      TICKTALE_VERIFICATION_OUTBOUND_INTERVAL_MS: '1000',
    }), logger, { now: () => NOW });
    try {
      const plugin = await resolveUstc(container);
      expect((await plugin.admit(request, context)).status).toBe('admitted');
      expect(await plugin.admit(request, context)).toEqual({ status: 'rejected', code: 'admission-already-used' });
    } finally {
      await container.close();
    }
  }, 60_000);
});
