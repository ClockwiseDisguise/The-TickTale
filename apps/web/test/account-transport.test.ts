import { describe, expect, it } from 'vitest';
import { createDemoTransport, unsupportedRemote, DEMO_ROOM } from '../src/features/account/demoTransport';

const profile = { id: 'visitor', username: 'visitor', displayName: '钟楼旅人', email: 'visitor@example.com', createdAt: 1 };

describe('isolated demo transport', () => {
  it('rejects network mode instead of inventing successful requests', async () => {
    await expect(unsupportedRemote()).rejects.toMatchObject({ code: 'unavailable' });
  });
  it('expires captcha after five minutes and accepts case-insensitive valid answers', async () => {
    let now = 1_000;
    const service = createDemoTransport({ now: () => now });
    const expired = service.getCaptcha();
    now += 300_001;
    await expect(service.login({ identifier: 'traveler', password: 'Ticktale2026', captchaId: expired.id, captcha: expired.code })).rejects.toMatchObject({ code: 'captcha-expired' });
    const fresh = service.getCaptcha();
    const result = await service.login({ identifier: 'traveler', password: 'Ticktale2026', captchaId: fresh.id, captcha: fresh.code.toLowerCase() });
    expect(result.username).toBe('traveler');
  });
  it('prevents login until verification, rejects reused verification links and checks case-insensitive uniqueness', async () => {
    const service = createDemoTransport();
    const captcha = service.getCaptcha();
    const pending = await service.register({ email: 'clock@example.com', username: 'Clock1', displayName: '钟楼访客', password: 'Ticktale2026', captchaId: captcha.id, captcha: captcha.code });
    let loginCaptcha = service.getCaptcha();
    await expect(service.login({ identifier: 'clock@example.com', password: 'Ticktale2026', captchaId: loginCaptcha.id, captcha: loginCaptcha.code })).rejects.toMatchObject({ code: 'email-unverified' });
    await service.verifyEmail(pending.token);
    await expect(service.verifyEmail(pending.token)).rejects.toMatchObject({ code: 'verification-invalid' });
    loginCaptcha = service.getCaptcha();
    expect((await service.login({ identifier: 'CLOCK1', password: 'Ticktale2026', captchaId: loginCaptcha.id, captcha: loginCaptcha.code })).displayName).toBe('钟楼访客');
    expect(await service.checkAvailability('username', 'CLOCK1')).toBe(false);
  });
  it('enforces the resend cooldown and thirty-minute verification expiry', async () => {
    let now = 10;
    const service = createDemoTransport({ now: () => now });
    const captcha = service.getCaptcha();
    const pending = await service.register({ email: 'clock@example.com', username: 'clock1', displayName: '钟楼访客', password: 'Ticktale2026', captchaId: captcha.id, captcha: captcha.code });
    await expect(service.resendVerification(pending.email)).rejects.toMatchObject({ code: 'rate-limited', retryAt: 60_010 });
    now += 30 * 60_000 + 1;
    await expect(service.verifyEmail(pending.token)).rejects.toMatchObject({ code: 'verification-expired' });
    const replacement = await service.resendVerification(pending.email);
    await expect(service.verifyEmail(replacement.token)).resolves.toBeUndefined();
  });
  it('locks an account after five wrong passwords without leaking unknown usernames', async () => {
    let now = 100;
    const service = createDemoTransport({ now: () => now });
    for (let i = 0; i < 5; i++) {
      const captcha = service.getCaptcha();
      await expect(service.login({ identifier: 'traveler', password: 'wrong', captchaId: captcha.id, captcha: captcha.code })).rejects.toMatchObject({ code: i === 4 ? 'account-locked' : 'invalid-credentials' });
    }
    const blockedCaptcha = service.getCaptcha();
    await expect(service.login({ identifier: 'traveler', password: 'Ticktale2026', captchaId: blockedCaptcha.id, captcha: blockedCaptcha.code })).rejects.toMatchObject({ code: 'account-locked' });
    now += 15 * 60_000 + 1;
    const captcha = service.getCaptcha();
    expect((await service.login({ identifier: 'traveler', password: 'Ticktale2026', captchaId: captcha.id, captcha: captcha.code })).username).toBe('traveler');
  });
  it('checks the room key and limits repeated failures per user and room', async () => {
    let now = 100;
    const service = createDemoTransport({ now: () => now });
    for (let i = 0; i < 5; i++) await expect(service.joinRoom(profile, DEMO_ROOM.id, 'wrong')).rejects.toMatchObject({ code: i === 4 ? 'join-cooldown' : 'wrong-room-key' });
    await expect(service.joinRoom(profile, DEMO_ROOM.id, DEMO_ROOM.key)).rejects.toMatchObject({ code: 'join-cooldown' });
    now += 60_001;
    const room = await service.joinRoom(profile, DEMO_ROOM.id, DEMO_ROOM.key);
    expect(room).toMatchObject({ id: '731204', viewer: 'player', mode: 'joined', demo: true });
  });
  it('prevents a second active room and releases membership when abandoning', async () => {
    const service = createDemoTransport();
    const first = await service.createRoom(profile, '今晚的钟楼', 'Night26');
    expect(first.id).toMatch(/^\d{6}$/);
    await expect(service.createRoom(profile, '第二个钟楼', 'Night26')).rejects.toMatchObject({ code: 'active-room', roomId: first.id });
    await service.abandonRoom(profile.id);
    await expect(service.joinRoom(profile, first.id, 'Night26')).rejects.toMatchObject({ code: 'room-closed' });
    expect((await service.joinRoom(profile, DEMO_ROOM.id, DEMO_ROOM.key)).id).toBe('731204');
  });
  it('preserves a room-key cooldown across refresh without blocking a different account', async () => {
    let now = 500;
    const values = new Map<string, string>();
    const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
    const beforeRefresh = createDemoTransport({ storage, now: () => now });
    for (let index = 0; index < 5; index++) await expect(beforeRefresh.joinRoom(profile, DEMO_ROOM.id, 'wrong')).rejects.toMatchObject({ code: index === 4 ? 'join-cooldown' : 'wrong-room-key' });
    const afterRefresh = createDemoTransport({ storage, now: () => now });
    await expect(afterRefresh.joinRoom(profile, DEMO_ROOM.id, DEMO_ROOM.key)).rejects.toMatchObject({ code: 'join-cooldown', retryAt: 60_500 });
    expect((await afterRefresh.joinRoom({ ...profile, id: 'another-visitor' }, DEMO_ROOM.id, DEMO_ROOM.key)).viewer).toBe('player');
    now += 60_001;
    expect((await afterRefresh.joinRoom(profile, DEMO_ROOM.id, DEMO_ROOM.key)).viewer).toBe('player');
  });
  it('removes every membership when the owner closes a room', async () => {
    const service = createDemoTransport();
    const guest = { ...profile, id: 'guest-account' };
    const room = await service.createRoom(profile, '待解散房间', 'Night26');
    await service.joinRoom(guest, room.id, 'Night26');
    await service.abandonRoom(profile.id);
    expect(await service.activeRoom(guest.id)).toBeUndefined();
    expect(await service.activeRoom(profile.id)).toBeUndefined();
    expect((await service.createRoom(guest, '新的房间', 'Night26')).viewer).toBe('storyteller');
  });
  it('does not persist plaintext passwords or room keys', async () => {
    const values = new Map<string, string>();
    const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
    const service = createDemoTransport({ storage });
    const captcha = service.getCaptcha();
    await service.register({ email: 'clock@example.com', username: 'clock1', displayName: '钟楼访客', password: 'DistinctPassword123', captchaId: captcha.id, captcha: captcha.code });
    await service.createRoom(profile, '我的房间', 'DistinctKey123');
    expect([...values.values()].join('')).not.toContain('DistinctPassword123');
    expect([...values.values()].join('')).not.toContain('DistinctKey123');
  });
});
