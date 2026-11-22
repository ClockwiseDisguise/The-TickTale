import { describe, expect, it } from 'vitest';
import { createAccountTestKit } from './account-test-kit.js';

const PNG = `data:image/png;base64,${Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00,
]).toString('base64')}`;
const PNG_ALT = `data:image/png;base64,${Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02, 0x03, 0x04,
]).toString('base64')}`;
const registration = {
  username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝', password: 'a long passphrase 🔔',
};

describe('avatar frame service', () => {
  it('creates a versioned catalog entry and lists it with admin timestamps', async () => {
    const kit = createAccountTestKit();
    const frame = await kit.avatarFrames.create({ name: ' 金边 ', image: PNG });
    expect(frame).toMatchObject({ id: 'frame-1', name: '金边', disabled: false, createdAt: 1000, updatedAt: 1000, disabledAt: null });
    expect(frame.url).toMatch(/^\/api\/avatar-frames\/frame-1\/[0-9a-f]{16}\.png$/);
    expect(await kit.avatarFrames.list()).toEqual([{ id: 'frame-1', name: '金边', url: frame.url, disabled: false }]);
    expect(await kit.avatarFrames.listAdmin()).toEqual([frame]);
    expect(await kit.avatarFrames.find('frame-1')).toEqual({ id: 'frame-1', name: '金边', url: frame.url, disabled: false });
    expect(await kit.avatarFrames.find('missing')).toBeUndefined();
  });

  it('rejects invalid names and images with invalid-avatar-frame', async () => {
    const kit = createAccountTestKit();
    await expect(kit.avatarFrames.create({ name: '   ', image: PNG })).rejects.toMatchObject({ code: 'invalid-avatar-frame' });
    await expect(kit.avatarFrames.create({ name: 'a'.repeat(25), image: PNG })).rejects.toMatchObject({ code: 'invalid-avatar-frame' });
    await expect(kit.avatarFrames.create({ name: '金边', image: 'data:text/plain;base64,aGVsbG8=' }))
      .rejects.toMatchObject({ code: 'invalid-avatar-frame' });
  });

  it('keeps disabled frames in the catalog while rejecting new selections', async () => {
    const kit = createAccountTestKit();
    const frame = await kit.avatarFrames.create({ name: '金边', image: PNG });
    const profile = await kit.accounts.register(registration);
    await kit.accounts.updateAvatarFrame(profile.id, frame.id);
    kit.clock.time = 2000;
    const disabled = await kit.avatarFrames.update(frame.id, { disabled: true });
    expect(disabled).toMatchObject({ disabled: true, disabledAt: 2000, updatedAt: 2000 });
    expect(await kit.avatarFrames.list()).toMatchObject([{ id: frame.id, disabled: true }]);
    // 已选中过的资料保留冻结引用；停用只拦新选择。
    expect(await kit.accounts.getProfile(profile.id)).toMatchObject({ avatarFrameId: frame.id });
    await expect(kit.accounts.updateAvatarFrame(profile.id, frame.id)).rejects.toMatchObject({ code: 'avatar-frame-disabled' });
    await expect(kit.accounts.updateAvatarFrame(profile.id, 'missing')).rejects.toMatchObject({ code: 'avatar-frame-not-found' });
    const enabled = await kit.avatarFrames.update(frame.id, { disabled: false });
    expect(enabled).toMatchObject({ disabled: false, disabledAt: null });
    expect((await kit.accounts.updateAvatarFrame(profile.id, frame.id)).avatarFrameId).toBe(frame.id);
    expect((await kit.accounts.updateAvatarFrame(profile.id, null)).avatarFrameId).toBeNull();
  });

  it('replaces the image URL and serves the current bytes for any version', async () => {
    const kit = createAccountTestKit();
    const frame = await kit.avatarFrames.create({ name: '金边', image: PNG });
    kit.clock.time = 2000;
    const replaced = await kit.avatarFrames.replaceImage(frame.id, PNG_ALT);
    expect(replaced.url).not.toBe(frame.url);
    expect(replaced).toMatchObject({ updatedAt: 2000, createdAt: 1000 });
    const image = await kit.avatarFrames.getImage(frame.id);
    expect(image).toMatchObject({ version: replaced.url.split('/').at(-1)!.slice(0, 16), mime: 'image/png' });
    expect(image?.bytes.equals(Buffer.from(PNG_ALT.split(',')[1]!, 'base64'))).toBe(true);
    expect(await kit.avatarFrames.getImage('missing')).toBeUndefined();
  });

  it('deletes the frame and clears account references', async () => {
    const kit = createAccountTestKit();
    const frame = await kit.avatarFrames.create({ name: '金边', image: PNG });
    const profile = await kit.accounts.register(registration);
    await kit.accounts.updateAvatarFrame(profile.id, frame.id);
    const removed = await kit.avatarFrames.delete(frame.id);
    expect(removed.id).toBe(frame.id);
    expect(await kit.avatarFrames.find(frame.id)).toBeUndefined();
    expect((await kit.accounts.getProfile(profile.id))?.avatarFrameId).toBeNull();
    await expect(kit.avatarFrames.delete(frame.id)).rejects.toMatchObject({ code: 'avatar-frame-not-found' });
    await expect(kit.avatarFrames.update(frame.id, { name: '新名字' })).rejects.toMatchObject({ code: 'avatar-frame-not-found' });
    await expect(kit.avatarFrames.replaceImage(frame.id, PNG)).rejects.toMatchObject({ code: 'avatar-frame-not-found' });
  });
});
