import { afterEach, describe, expect, it } from 'vitest';
import type { AccountId } from '@ticktale/core';
import type { RegistrationSubjectRepository } from '@ticktale/accounts';
import { createInMemoryRegistrationSubjectRepository } from '@ticktale/persistence';
import { createSubjectDigest } from '../../src/infrastructure/admission/subject-digest.js';
import { createUstcQqProofAdmissionPlugin } from '../../src/infrastructure/admission/ustc-qq-proof.js';
import { createAccountHttpTestKit, solvedCaptcha } from '../support/account-http-test-kit.js';

const { startServer, request, closeServers } = createAccountHttpTestKit();
afterEach(closeServers);

// 全部取值都是脱敏后的假数据，结构与实测页面一致。
const PLUGIN_ID = 'ustc-qq-proof';
const VERSION = '1.0.0';
const PROOF_CODE = '1234567890';
const OTHER_PROOF_CODE = '1234567891';
const QQ = '1000000001';
const STUDENT_ID = 'PB0000001';
const SUBJECT_KEY = 'http-test-subject-key';
const SUBJECT_TTL_MS = 600_000;
const PASSWORD = 'CorrectHorseBatteryStaple1';
/** 测试夹具的时钟固定在 1_000_000；占位窗口在此之前不会过期。 */
const NOW = 1_000_000;

type TestServer = Awaited<ReturnType<typeof startServer>>;

interface ErrorBody { error: { code: string } }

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

function subjectDigest(studentId = STUDENT_ID): string {
  return createSubjectDigest(SUBJECT_KEY).compute(PLUGIN_ID, studentId);
}

/** 出站一律走注入的 stub：证明页由用例给定，绝不触达真实站点。 */
async function startUstcServer(options: { studentId?: string; qq?: string } = {}) {
  const subjects = createInMemoryRegistrationSubjectRepository();
  const outbound: string[] = [];
  const stub: typeof fetch = async (input) => {
    const url = String(input);
    outbound.push(url);
    const proofCode = /\/p\/(\d{10})\//.exec(url)?.[1] ?? '';
    return new Response(proofPage(proofCode, options.studentId ?? STUDENT_ID, options.qq ?? QQ), {
      status: 200, headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  };
  const plugin = createUstcQqProofAdmissionPlugin({
    subjects,
    digest: createSubjectDigest(SUBJECT_KEY),
    fetch: stub,
    outboundIntervalMs: 1,
    subjectTtlMs: SUBJECT_TTL_MS,
  });
  const server = await startServer({}, { admissionPlugins: () => [plugin] });
  return { server, subjects, outbound };
}

function registration(
  server: TestServer,
  credentials: Record<string, string>,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    username: 'newcomer', email: 'newcomer@qq.com', displayName: '新人', password: PASSWORD,
    admission: { pluginId: PLUGIN_ID, credentials },
    ...solvedCaptcha(server.captcha), ...overrides,
  };
}

function credentials(overrides: Record<string, string> = {}): Record<string, string> {
  return { proofCode: PROOF_CODE, qq: QQ, studentId: STUDENT_ID, ...overrides };
}

async function errorCode(response: Response): Promise<string> {
  return ((await response.json()) as ErrorBody).error.code;
}

/** 占用是否已转成长期占用：窗口早已过去仍不能被接管，说明 expires_at 已是 NULL。 */
async function expectPermanentlyClaimed(subjects: RegistrationSubjectRepository, studentId = STUDENT_ID): Promise<void> {
  await expect(subjects.claim(PLUGIN_ID, VERSION, subjectDigest(studentId), NOW + SUBJECT_TTL_MS * 10, SUBJECT_TTL_MS))
    .rejects.toMatchObject({ code: 'admission-already-used' });
}

describe('ustc-qq-proof registration over HTTP', () => {
  it('registers a student whose three credentials match the proof page', async () => {
    const { server, subjects, outbound } = await startUstcServer();
    const response = await request(server, '/api/auth/register', {
      method: 'POST', body: registration(server, credentials()),
    });
    expect(response.status).toBe(201);
    expect(((await response.json()) as { username: string }).username).toBe('newcomer');
    expect(outbound).toEqual([`https://qq.ustc.life/p/${PROOF_CODE}/`]);

    // 账号写入成功后 confirm 已执行：占位窗口被清空，长期占用不能被接管。
    await expectPermanentlyClaimed(subjects);
  });

  it('publishes the plugin descriptor through /api/config', async () => {
    const { server } = await startUstcServer();
    const config = await request(server, '/api/config');
    expect(config.status).toBe(200);
    expect(await config.json()).toEqual({
      admissionPlugins: [{
        id: PLUGIN_ID,
        title: '中国科学技术大学学号验证',
        fields: [
          {
            name: 'proofCode', label: '证明码', required: true, maxLength: 10, inputMode: 'numeric',
            hint: '在 qq.ustc.life 生成证明码，并选择展示完整学号（10 位证明码）',
          },
          { name: 'qq', label: 'QQ 号', required: true, maxLength: 12, inputMode: 'numeric', hint: '须与证明页展示的 QQ 号一致' },
          { name: 'studentId', label: '学号', required: true, maxLength: 32, hint: '须与证明页展示的完整学号一致' },
        ],
      }],
    });
  });

  it('rejects a credential set that does not match the descriptor', async () => {
    const { server, outbound } = await startUstcServer();
    const { qq: _qq, ...missingQq } = credentials();
    const response = await request(server, '/api/auth/register', {
      method: 'POST', body: registration(server, missingQq),
    });
    expect(response.status).toBe(400);
    expect(await errorCode(response)).toBe('invalid-request');

    const unknown = await request(server, '/api/auth/register', {
      method: 'POST', body: registration(server, credentials({ extra: 'x' })),
    });
    expect(unknown.status).toBe(400);
    expect(await errorCode(unknown)).toBe('invalid-request');
    // descriptor 校验发生在插件之前：既不出站也不占用 subject。
    expect(outbound).toEqual([]);
  });

  it('rejects a masked student id as an incomplete proof', async () => {
    const { server } = await startUstcServer({ studentId: `${STUDENT_ID}*` });
    // 顺序契约：页面学号被掩码时，用户填的学号再完整也只说明「证明不足」，不是「填错」。
    const response = await request(server, '/api/auth/register', {
      method: 'POST', body: registration(server, credentials({ studentId: STUDENT_ID })),
    });
    expect(response.status).toBe(400);
    expect(await errorCode(response)).toBe('admission-incomplete');
  });

  it('reports a mismatch when the page is complete but the user typed a masked id', async () => {
    const { server } = await startUstcServer();
    const response = await request(server, '/api/auth/register', {
      method: 'POST', body: registration(server, credentials({ studentId: `${STUDENT_ID}*` })),
    });
    expect(response.status).toBe(400);
    expect(await errorCode(response)).toBe('admission-mismatch');
  });

  it('answers 409 when the same student id registers twice', async () => {
    const { server } = await startUstcServer();
    expect((await request(server, '/api/auth/register', {
      method: 'POST', body: registration(server, credentials()),
    })).status).toBe(201);

    const second = await request(server, '/api/auth/register', {
      method: 'POST',
      body: registration(server, credentials({ proofCode: OTHER_PROOF_CODE }), {
        username: 'newcomer2', email: 'newcomer2@qq.com',
      }),
    });
    expect(second.status).toBe(409);
    expect(await errorCode(second)).toBe('admission-already-used');
  });

  it('recycles the subject when the account write fails', async () => {
    const { server, subjects } = await startUstcServer();
    // 夹具里已有 admin 账号：绑定先于写入，占位行必须在写入失败后被回收。
    const failed = await request(server, '/api/auth/register', {
      method: 'POST', body: registration(server, credentials(), { username: 'admin', email: 'fresh@qq.com' }),
    });
    expect(failed.status).toBe(409);
    expect(await errorCode(failed)).toBe('username-taken');

    // 库中不残留指向不存在账号的 bound 行：同一学号可以立刻被重新占用。
    const { id } = await subjects.claim(PLUGIN_ID, VERSION, subjectDigest(), NOW, SUBJECT_TTL_MS);
    await subjects.release(id);

    const retried = await request(server, '/api/auth/register', {
      method: 'POST', body: registration(server, credentials()),
    });
    expect(retried.status).toBe(201);
    await expectPermanentlyClaimed(subjects);
  });

  it('keeps a bound row only while the account write is still in flight', async () => {
    const { server, subjects } = await startUstcServer();
    // 模拟进程在 bind 与账号写入之间崩溃：窗口未过，同一学号仍被占用。
    const { id } = await subjects.claim(PLUGIN_ID, VERSION, subjectDigest(), NOW, SUBJECT_TTL_MS);
    await subjects.bind(id, 'ghost-account' as AccountId, NOW);

    const blocked = await request(server, '/api/auth/register', {
      method: 'POST', body: registration(server, credentials()),
    });
    expect(blocked.status).toBe(409);
    expect(await errorCode(blocked)).toBe('admission-already-used');
  });
});
