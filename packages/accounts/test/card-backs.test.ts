import { describe, expect, it } from 'vitest';
import { createAccountTestKit } from './account-test-kit.js';

function png(width: number, height: number): string {
  const bytes = Buffer.alloc(29);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12, 'latin1');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return `data:image/png;base64,${bytes.toString('base64')}`;
}

function webpVp8x(width: number, height: number, animation = false): string {
  const bytes = Buffer.alloc(30);
  bytes.write('RIFF', 0, 'latin1');
  bytes.writeUInt32LE(22, 4);
  bytes.write('WEBP', 8, 'latin1');
  bytes.write('VP8X', 12, 'latin1');
  bytes.writeUInt32LE(10, 16);
  bytes[20] = animation ? 0x02 : 0;
  const w = width - 1, h = height - 1;
  bytes[24] = w & 0xff;
  bytes[25] = (w >> 8) & 0xff;
  bytes[26] = (w >> 16) & 0xff;
  bytes[27] = h & 0xff;
  bytes[28] = (h >> 8) & 0xff;
  bytes[29] = (h >> 16) & 0xff;
  return `data:image/webp;base64,${bytes.toString('base64')}`;
}

const BACK = { name: ' 暮色 ', image: png(300, 420) };
const registration = {
  username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝', password: 'a long passphrase 🔔',
};

describe('card back service', () => {
  it('creates a versioned catalog entry with parsed dimensions', async () => {
    const kit = createAccountTestKit();
    const cardBack = await kit.cardBacks.create(BACK);
    expect(cardBack).toMatchObject({
      id: 'card-back-1', name: '暮色', width: 300, height: 420,
      disabled: false, createdAt: 1000, updatedAt: 1000, disabledAt: null,
    });
    expect(cardBack.url).toMatch(/^\/api\/card-backs\/card-back-1\/[0-9a-f]{16}\.png$/);
    expect(await kit.cardBacks.list()).toEqual([{
      id: 'card-back-1', name: '暮色', url: cardBack.url, width: 300, height: 420, disabled: false,
    }]);
    expect(await kit.cardBacks.listAdmin()).toEqual([cardBack]);
    expect(await kit.cardBacks.find('missing')).toBeUndefined();
  });

  it('reads WebP canvas size and rejects animated WebP', async () => {
    const kit = createAccountTestKit();
    const cardBack = await kit.cardBacks.create({ ...BACK, image: webpVp8x(640, 900) });
    expect(cardBack).toMatchObject({ width: 640, height: 900 });
    expect(cardBack.url).toMatch(/\.webp$/);
    await expect(kit.cardBacks.create({ ...BACK, name: '动图', image: webpVp8x(640, 900, true) }))
      .rejects.toMatchObject({ code: 'invalid-card-back' });
  });

  it('rejects unsupported formats, corrupt headers and unsafe numbers', async () => {
    const kit = createAccountTestKit();
    const gif = `data:image/gif;base64,${Buffer.from('GIF89a........').toString('base64')}`;
    const jpeg = `data:image/jpeg;base64,${Buffer.from('\xff\xd8\xff\xe0').toString('base64')}`;
    await expect(kit.cardBacks.create({ ...BACK, image: gif })).rejects.toMatchObject({ code: 'invalid-card-back' });
    await expect(kit.cardBacks.create({ ...BACK, image: jpeg })).rejects.toMatchObject({ code: 'invalid-card-back' });
    await expect(kit.cardBacks.create({ ...BACK, image: 'data:image/png;base64,bm90LWEtcG5n' }))
      .rejects.toMatchObject({ code: 'invalid-card-back' });
    await expect(kit.cardBacks.create({ ...BACK, name: 'a'.repeat(25) })).rejects.toMatchObject({ code: 'invalid-card-back' });
    await expect(kit.cardBacks.create({ ...BACK, name: '  ' })).rejects.toMatchObject({ code: 'invalid-card-back' });
    await expect(kit.cardBacks.create({ ...BACK, image: png(2_147_483_648, 150) }))
      .rejects.toMatchObject({ code: 'invalid-card-back' });
  });

  it('renames, disables and still lists the entry for frozen references', async () => {
    const kit = createAccountTestKit();
    const cardBack = await kit.cardBacks.create(BACK);
    const profile = await kit.accounts.register(registration);
    await kit.accounts.updateCardBack(profile.id, cardBack.id);
    kit.clock.time = 2000;
    const renamed = await kit.cardBacks.update(cardBack.id, { name: '夜色' });
    expect(renamed).toMatchObject({ name: '夜色', updatedAt: 2000 });
    const disabled = await kit.cardBacks.update(cardBack.id, { disabled: true });
    expect(disabled).toMatchObject({ disabled: true, disabledAt: 2000, updatedAt: 2000 });
    expect(await kit.cardBacks.list()).toMatchObject([{ id: cardBack.id, disabled: true }]);
    expect(await kit.accounts.getProfile(profile.id)).toMatchObject({ cardBackId: cardBack.id });
    await expect(kit.accounts.updateCardBack(profile.id, cardBack.id))
      .rejects.toMatchObject({ code: 'card-back-disabled' });
    await expect(kit.accounts.updateCardBack(profile.id, 'missing'))
      .rejects.toMatchObject({ code: 'card-back-not-found' });
    await kit.cardBacks.update(cardBack.id, { disabled: false });
    expect((await kit.accounts.updateCardBack(profile.id, cardBack.id)).cardBackId).toBe(cardBack.id);
    expect((await kit.accounts.updateCardBack(profile.id, null)).cardBackId).toBeNull();
  });

  it('rejects empty updates', async () => {
    const kit = createAccountTestKit();
    const cardBack = await kit.cardBacks.create(BACK);
    await expect(kit.cardBacks.update(cardBack.id, {})).rejects.toMatchObject({ code: 'invalid-card-back' });
    await expect(kit.cardBacks.update('missing', { name: '缺失' })).rejects.toMatchObject({ code: 'card-back-not-found' });
  });

  it('replaces the image, changes the version and reads the stored image', async () => {
    const kit = createAccountTestKit();
    const cardBack = await kit.cardBacks.create(BACK);
    kit.clock.time = 2000;
    const replaced = await kit.cardBacks.replaceImage(cardBack.id, { image: png(100, 160) });
    expect(replaced).toMatchObject({ width: 100, height: 160, updatedAt: 2000 });
    expect(replaced.url).not.toBe(cardBack.url);
    await expect(kit.cardBacks.replaceImage(cardBack.id, { image: 'data:image/png;base64,bm90LWEtcG5n' }))
      .rejects.toMatchObject({ code: 'invalid-card-back' });
    const image = await kit.cardBacks.getImage(cardBack.id);
    expect(image).toMatchObject({ mime: 'image/png' });
    expect(await kit.cardBacks.getImage('missing')).toBeUndefined();
  });

  it('deletes the entry and clears account references', async () => {
    const kit = createAccountTestKit();
    const cardBack = await kit.cardBacks.create(BACK);
    const profile = await kit.accounts.register(registration);
    await kit.accounts.updateCardBack(profile.id, cardBack.id);
    const removed = await kit.cardBacks.delete(cardBack.id);
    expect(removed.id).toBe(cardBack.id);
    expect(await kit.cardBacks.find(cardBack.id)).toBeUndefined();
    expect((await kit.accounts.getProfile(profile.id))?.cardBackId).toBeNull();
    await expect(kit.cardBacks.delete(cardBack.id)).rejects.toMatchObject({ code: 'card-back-not-found' });
    await expect(kit.cardBacks.update(cardBack.id, { name: '新名字' }))
      .rejects.toMatchObject({ code: 'card-back-not-found' });
    await expect(kit.cardBacks.replaceImage(cardBack.id, { image: png(10, 10) }))
      .rejects.toMatchObject({ code: 'card-back-not-found' });
  });
});
