import { describe, expect, it } from 'vitest';
import { normalizeBaseUrl, resolveAllowedAddresses } from '../src/ai/base-url.js';

describe('AI preset base URL policy', () => {
  it('任意 DNS 结果包含禁止地址时拒绝整个目标', async () => {
    await expect(resolveAllowedAddresses(
      'model.example',
      async () => [
        { address: '203.0.113.10' },
        { address: '169.254.169.254' },
      ],
    )).rejects.toMatchObject({
      code: 'invalid-ai-preset',
    });
  });

  it('允许管理员配置的正常内网模型', async () => {
    const result = await resolveAllowedAddresses(
      'model.internal',
      async () => [
        { address: '10.0.0.10' },
        { address: '192.168.1.20' },
      ],
    );

    expect(result).toEqual([
      '10.0.0.10',
      '192.168.1.20',
    ]);
  });

  it('HTTP 内网域名解析到公网时拒绝发送', async () => {
    const { resolveModelTarget } =
      await import('../src/ai/base-url.js');

    await expect(resolveModelTarget(
      'http://model.internal/v1/chat/completions',
      async () => [{ address: '203.0.113.10' }],
    )).rejects.toMatchObject({
      code: 'invalid-ai-preset',
    });
  });

  function expectInvalidBaseUrl(value: string): void {
    try {
      normalizeBaseUrl(value);
    } catch (error) {
      expect((error as { code?: string }).code).toBe('invalid-ai-preset');
      return;
    }
    throw new Error(`expected ${value} to be rejected`);
  }

  it('blocks metadata and link-local endpoints', () => {
    for (const value of [
      'http://169.254.169.254/latest',
      'https://169.254.169.254/latest',
      'https://[fe80::1]/v1',
      'https://[::ffff:169.254.169.254]/v1',
      'https://[::ffff:a9fe:a9fe]/v1',
      // IPv4-translated 形式（0xffff 在第 8-9 字节）同样不得绕过元数据拦截。
      'https://[::ffff:0:a9fe:a9fe]/v1',
      'https://100.100.100.200/latest',
      'https://[fd00:ec2::254]/latest',
      'https://metadata.google.internal./v1',
      'https://metadata.tencentyun.com/v1',
    ]) {
      expectInvalidBaseUrl(value);
    }
  });

  it('accepts loopback, private and plaintext http endpoints on internal hosts', () => {
    for (const value of [
      'https://127.0.0.1:11434/v1', 'https://10.0.0.5/v1', 'https://172.20.0.1/v1',
      'https://192.168.1.2/v1', 'https://[::1]:11434/v1', 'https://[fc00::1]/v1',
      'https://[fec0::1]/v1', 'https://[::ffff:0:127.0.0.1]/v1',
      'https://93.184.216.34/v1', 'https://[2606:2800:220:1:248:1893:25c8:1946]/v1',
      'http://127.0.0.1:11434/v1', 'http://10.0.0.5/v1', 'http://192.168.1.2/v1',
      'http://[::1]:11434/v1', 'http://[fc00::1]/v1',
      'http://localhost:11434/v1', 'http://ollama/v1', 'http://ollama.local/v1',
      'http://ollama.internal/v1', 'http://nas.lan/v1', 'http://nas.home.arpa/v1',
      'http://router.home/v1', 'http://nas.corp/v1',
    ]) {
      expect(normalizeBaseUrl(value)).toContain('/v1');
    }
    expect(normalizeBaseUrl('http://127.0.0.1:11434/v1')).toBe('http://127.0.0.1:11434/v1');
    expect(normalizeBaseUrl('https://api.example.com/v1/')).toBe('https://api.example.com/v1');
  });

  it('requires https for public hosts', () => {
    for (const value of [
      'http://api.example.com/v1',
      'http://93.184.216.34/v1',
      'http://[2606:2800:220:1:248:1893:25c8:1946]/v1',
      'http://localhost.evil.example/v1',
      'http://api.example.com.internal.evil/v1',
    ]) {
      expectInvalidBaseUrl(value);
    }
  });

  it('rejects URLs whose normalized form exceeds the length limit', () => {
    const longPath = `https://a.example/${'例'.repeat(700)}`;
    expect(longPath.length).toBeLessThanOrEqual(2048);
    expectInvalidBaseUrl(longPath);
    expectInvalidBaseUrl(`https://a.example/${'a'.repeat(2048)}`);
  });

  it('validates resolved addresses so hostnames cannot smuggle metadata targets', async () => {
    expect(await resolveAllowedAddresses('127.0.0.1')).toEqual(['127.0.0.1']);
    expect(await resolveAllowedAddresses('fec0::1')).toEqual(['fec0::1']);
    expect(await resolveAllowedAddresses('93.184.216.34')).toEqual(['93.184.216.34']);
    expect((await resolveAllowedAddresses('localhost')).length).toBeGreaterThan(0);

    for (const host of [
      '169.254.169.254',
      '::ffff:169.254.169.254',
      '::ffff:0:a9fe:a9fe',
      'metadata.google.internal',
    ]) {
      await expect(resolveAllowedAddresses(host))
        .rejects.toMatchObject({ code: 'invalid-ai-preset' });
    }
  });
});
