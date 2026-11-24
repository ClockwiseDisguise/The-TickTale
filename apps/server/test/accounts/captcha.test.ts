import { describe, expect, it } from 'vitest';
import { renderCaptchaImage } from '../../src/application/accounts/captcha/captcha-image.js';
import { CAPTCHA_TTL_MS, createCaptchaService } from '../../src/application/accounts/captcha/captcha-service.js';

function expectCaptchaError(run: () => void, code: 'captcha-invalid' | 'captcha-expired'): void {
  try {
    run();
  } catch (error) {
    expect(error).toMatchObject({ code });
    return;
  }
  throw new Error('expected captcha verification to fail');
}

describe('captcha service', () => {
  it('issues five unambiguous characters valid for five minutes', () => {
    const service = createCaptchaService({ now: () => 1_000 });
    const challenge = service.issue();
    expect(challenge.code).toMatch(/^[A-HJ-NP-Z2-9]{5}$/);
    expect(challenge.expiresAt).toBe(1_000 + CAPTCHA_TTL_MS);
  });

  it('accepts a case-insensitive answer exactly once', () => {
    const service = createCaptchaService();
    const challenge = service.issue();
    expect(() => service.consume(challenge.id, challenge.code.toLowerCase())).not.toThrow();
    expectCaptchaError(() => service.consume(challenge.id, challenge.code), 'captcha-expired');
  });

  it('consumes the challenge on a wrong answer', () => {
    const service = createCaptchaService();
    const challenge = service.issue();
    const wrong = challenge.code === 'AAAAA' ? 'BBBBB' : 'AAAAA';
    expectCaptchaError(() => service.consume(challenge.id, wrong), 'captcha-invalid');
    expectCaptchaError(() => service.consume(challenge.id, challenge.code), 'captcha-expired');
  });

  it('expires at the deadline and treats unknown ids as expired', () => {
    let now = 1_000;
    const service = createCaptchaService({ now: () => now });
    const challenge = service.issue();
    now += CAPTCHA_TTL_MS;
    expectCaptchaError(() => service.consume(challenge.id, challenge.code), 'captcha-expired');
    expectCaptchaError(() => service.consume('missing', 'ABCDE'), 'captcha-expired');
  });

  it('renders a self-contained SVG data URL without the plain answer', () => {
    const image = renderCaptchaImage('ABCDE');
    expect(image.startsWith('data:image/svg+xml;base64,')).toBe(true);
    const svg = Buffer.from(image.split(',')[1]!, 'base64').toString('utf8');
    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svg).not.toContain('ABCDE');
  });
});
