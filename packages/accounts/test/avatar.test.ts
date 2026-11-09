import { describe, expect, it } from 'vitest';
import type { AccountId } from '@ticktale/core';
import { avatarUrl, avatarVersion } from '../src/avatar-url.js';
import { normalizeAvatar, MAX_AVATAR_BYTES } from '../src/policies/avatar.js';
import { createAccountTestKit, password } from './account-test-kit.js';

const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00]);
const gifHeader = Buffer.from('GIF89a------', 'latin1');
const jpegHeader = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const webpHeader = Buffer.from('RIFF\u0024\u0000\u0000\u0000WEBP', 'latin1');
const dataUrl = (mime: string, bytes: Buffer): string => `data:${mime};base64,${bytes.toString('base64')}`;
const valid = {
  png: dataUrl('image/png', pngHeader),
  gif: dataUrl('image/gif', gifHeader),
  jpeg: dataUrl('image/jpeg', jpegHeader),
  webp: dataUrl('image/webp', webpHeader),
};

function expectInvalidAvatar(run: () => unknown): void {
  try {
    run();
  } catch (error) {
    expect(error).toMatchObject({ name: 'AccountError', code: 'invalid-avatar' });
    return;
  }
  throw new Error('expected an invalid avatar error');
}

describe('avatar policy', () => {
  it.each(Object.entries(valid))('accepts a canonical %s data URL', (_mime, url) => {
    expect(normalizeAvatar(url)).toBe(url);
  });

  it.each([
    ['svg', 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='],
    ['unpadded base64', 'data:image/png;base64,iVBORw0KGgo'],
    ['non-image', 'data:text/plain;base64,aGVsbG8='],
    ['missing data prefix', 'iVBORw0KGgo='],
    ['declared type mismatch', dataUrl('image/png', gifHeader)],
    ['truncated header', dataUrl('image/webp', Buffer.from('RIFF', 'latin1'))],
    ['empty payload', 'data:image/png;base64,'],
    ['line-wrapped payload', `data:image/png;base64,${pngHeader.toString('base64').slice(0, 4)}\n${pngHeader.toString('base64').slice(4)}`],
  ])('rejects %s', (_case, url) => {
    expectInvalidAvatar(() => normalizeAvatar(url));
  });

  it('rejects an image above the decoded byte limit', () => {
    const oversized = Buffer.concat([pngHeader, Buffer.alloc(MAX_AVATAR_BYTES)]);
    expectInvalidAvatar(() => normalizeAvatar(dataUrl('image/png', oversized)));
  });
});

describe('account avatar update', () => {
  const registration = { username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝', password };

  it('stores the normalized avatar and returns a versioned cache URL on the profile', async () => {
    const kit = createAccountTestKit();
    const profile = await kit.accounts.register(registration);
    expect(profile.avatar).toBeNull();

    const updated = await kit.accounts.updateAvatar(profile.id, valid.webp);
    const version = avatarVersion(valid.webp);
    const url = avatarUrl(profile.id, valid.webp, version);
    expect(updated).toEqual({ ...profile, avatar: url });
    expect(url).toMatch(/^\/api\/avatars\/account-1\/[0-9a-f]{16}\.webp$/);
    expect(kit.accountRows.get(profile.id)).toMatchObject({ avatar: valid.webp, avatarVersion: version });
    expect(await kit.accounts.getProfile(profile.id)).toEqual(updated);
    expect(await kit.accounts.getAvatarImage(profile.id)).toMatchObject({
      version,
      mime: 'image/webp',
      bytes: webpHeader,
    });
  });

  it('reads the stored version instead of re-hashing the image', async () => {
    const kit = createAccountTestKit();
    const profile = await kit.accounts.register(registration);
    await kit.accounts.updateAvatar(profile.id, valid.png);
    // 存储里的版本是唯一真相：即使与内容摘要不一致，投影和读取都原样复用。
    kit.accountRows.set(profile.id, { ...kit.accountRows.get(profile.id)!, avatarVersion: 'deadbeefdeadbeef' });
    expect((await kit.accounts.getProfile(profile.id))?.avatar)
      .toBe('/api/avatars/account-1/deadbeefdeadbeef.png');
    expect(await kit.accounts.getAvatarImage(profile.id)).toMatchObject({
      version: 'deadbeefdeadbeef',
      mime: 'image/png',
    });
  });

  it('changes the avatar URL whenever the image content changes', async () => {
    const kit = createAccountTestKit();
    const profile = await kit.accounts.register(registration);
    const first = await kit.accounts.updateAvatar(profile.id, valid.webp);
    const second = await kit.accounts.updateAvatar(profile.id, valid.png);
    expect(first.avatar).not.toBe(second.avatar);
    expect(second.avatar).toMatch(/\.png$/);
  });

  it('still exposes the avatar resource of a disabled account', async () => {
    const kit = createAccountTestKit();
    const profile = await kit.accounts.register(registration);
    await kit.accounts.updateAvatar(profile.id, valid.png);
    expect(await kit.accounts.getAvatarImage('missing' as AccountId)).toBeUndefined();
    kit.accountRows.set(profile.id, { ...kit.accountRows.get(profile.id)!, status: 'disabled' });
    expect(await kit.accounts.getAvatarImage(profile.id)).toMatchObject({
      version: avatarVersion(valid.png),
      mime: 'image/png',
    });
  });

  it('rejects an invalid image without touching the stored account', async () => {
    const kit = createAccountTestKit();
    const profile = await kit.accounts.register(registration);
    await expect(kit.accounts.updateAvatar(profile.id, 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='))
      .rejects.toMatchObject({ code: 'invalid-avatar' });
    expect(kit.accountRows.get(profile.id)?.avatar).toBeNull();
  });

  it('refuses to update a missing or disabled account', async () => {
    const kit = createAccountTestKit();
    const profile = await kit.accounts.register(registration);
    kit.accountRows.set(profile.id, { ...kit.accountRows.get(profile.id)!, status: 'disabled' });
    await expect(kit.accounts.updateAvatar(profile.id, valid.png)).rejects.toMatchObject({ code: 'account-unavailable' });
    await expect(kit.accounts.updateAvatar('missing' as AccountId, valid.png)).rejects.toMatchObject({ code: 'account-unavailable' });
  });
});
