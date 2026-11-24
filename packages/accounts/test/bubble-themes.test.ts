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

const WARM = {
  name: ' 暖白 ', image: png(325, 150),
  slice: { top: 50, right: 62, bottom: 40, left: 112 }, scaleBp: 620, textColor: '#1F2933',
};
const registration = {
  username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝', password: 'a long passphrase 🔔',
};

describe('bubble theme service', () => {
  it('creates a versioned catalog entry with parsed dimensions and normalized layout', async () => {
    const kit = createAccountTestKit();
    const theme = await kit.bubbleThemes.create(WARM);
    expect(theme).toMatchObject({
      id: 'theme-1', name: '暖白', width: 325, height: 150,
      slice: WARM.slice, scaleBp: 620, textColor: '#1f2933',
      disabled: false, createdAt: 1000, updatedAt: 1000, disabledAt: null,
    });
    expect(theme.url).toMatch(/^\/api\/bubble-themes\/theme-1\/[0-9a-f]{16}\.png$/);
    expect(await kit.bubbleThemes.list()).toEqual([{
      id: 'theme-1', name: '暖白', url: theme.url, width: 325, height: 150,
      slice: WARM.slice, scaleBp: 620, textColor: '#1f2933', disabled: false,
    }]);
    expect(await kit.bubbleThemes.listAdmin()).toEqual([theme]);
    expect(await kit.bubbleThemes.find('missing')).toBeUndefined();
  });

  it('reads WebP canvas size and rejects animated WebP', async () => {
    const kit = createAccountTestKit();
    const theme = await kit.bubbleThemes.create({ ...WARM, image: webpVp8x(640, 200) });
    expect(theme).toMatchObject({ width: 640, height: 200 });
    expect(theme.url).toMatch(/\.webp$/);
    await expect(kit.bubbleThemes.create({ ...WARM, name: '动图', image: webpVp8x(640, 200, true) }))
      .rejects.toMatchObject({ code: 'invalid-bubble-theme' });
  });

  it('rejects unsupported formats, inconsistent slices and unsafe numbers', async () => {
    const kit = createAccountTestKit();
    const gif = `data:image/gif;base64,${Buffer.from('GIF89a........').toString('base64')}`;
    await expect(kit.bubbleThemes.create({ ...WARM, image: gif })).rejects.toMatchObject({ code: 'invalid-bubble-theme' });
    await expect(kit.bubbleThemes.create({ ...WARM, slice: { ...WARM.slice, left: 263 } }))
      .rejects.toMatchObject({ code: 'invalid-bubble-theme' });
    await expect(kit.bubbleThemes.create({ ...WARM, slice: { ...WARM.slice, top: 110 } }))
      .rejects.toMatchObject({ code: 'invalid-bubble-theme' });
    await expect(kit.bubbleThemes.create({ ...WARM, slice: { ...WARM.slice, top: -1 } }))
      .rejects.toMatchObject({ code: 'invalid-bubble-theme' });
    await expect(kit.bubbleThemes.create({ ...WARM, scaleBp: 0 })).rejects.toMatchObject({ code: 'invalid-bubble-theme' });
    await expect(kit.bubbleThemes.create({ ...WARM, textColor: '#fff' })).rejects.toMatchObject({ code: 'invalid-bubble-theme' });
    await expect(kit.bubbleThemes.create({ ...WARM, name: 'a'.repeat(25) })).rejects.toMatchObject({ code: 'invalid-bubble-theme' });
  });

  it('bounds dimensions and scale to the int4 storage limit', async () => {
    const kit = createAccountTestKit();
    const theme = await kit.bubbleThemes.create({ ...WARM, scaleBp: 2_147_483_647 });
    expect(theme.scaleBp).toBe(2_147_483_647);
    await expect(kit.bubbleThemes.create({ ...WARM, scaleBp: 2_147_483_648 }))
      .rejects.toMatchObject({ code: 'invalid-bubble-theme' });
    await expect(kit.bubbleThemes.create({ ...WARM, image: png(2_147_483_648, 150) }))
      .rejects.toMatchObject({ code: 'invalid-bubble-theme' });
  });

  it('keeps disabled themes in the catalog while rejecting new selections', async () => {
    const kit = createAccountTestKit();
    const theme = await kit.bubbleThemes.create(WARM);
    const profile = await kit.accounts.register(registration);
    await kit.accounts.updateBubbleTheme(profile.id, theme.id);
    kit.clock.time = 2000;
    const disabled = await kit.bubbleThemes.update(theme.id, { disabled: true });
    expect(disabled).toMatchObject({ disabled: true, disabledAt: 2000, updatedAt: 2000 });
    expect(await kit.bubbleThemes.list()).toMatchObject([{ id: theme.id, disabled: true }]);
    expect(await kit.accounts.getProfile(profile.id)).toMatchObject({ bubbleThemeId: theme.id });
    await expect(kit.accounts.updateBubbleTheme(profile.id, theme.id))
      .rejects.toMatchObject({ code: 'bubble-theme-disabled' });
    await expect(kit.accounts.updateBubbleTheme(profile.id, 'missing'))
      .rejects.toMatchObject({ code: 'bubble-theme-not-found' });
    await kit.bubbleThemes.update(theme.id, { disabled: false });
    expect((await kit.accounts.updateBubbleTheme(profile.id, theme.id)).bubbleThemeId).toBe(theme.id);
    expect((await kit.accounts.updateBubbleTheme(profile.id, null)).bubbleThemeId).toBeNull();
  });

  it('updates layout within the stored dimensions', async () => {
    const kit = createAccountTestKit();
    const theme = await kit.bubbleThemes.create(WARM);
    kit.clock.time = 2000;
    const updated = await kit.bubbleThemes.update(theme.id, {
      name: '暖白日间', scaleBp: 500, textColor: '#FFFFFF'.toLowerCase(),
      slice: { top: 4, right: 8, bottom: 6, left: 12 },
    });
    expect(updated).toMatchObject({
      name: '暖白日间', scaleBp: 500, textColor: '#ffffff', slice: { top: 4, right: 8, bottom: 6, left: 12 }, updatedAt: 2000,
    });
    await expect(kit.bubbleThemes.update(theme.id, {})).rejects.toMatchObject({ code: 'invalid-bubble-theme' });
    await expect(kit.bubbleThemes.update(theme.id, { slice: { top: 120, right: 0, bottom: 40, left: 0 } }))
      .rejects.toMatchObject({ code: 'invalid-bubble-theme' });
  });

  it('replaces the image and can update the layout in the same write', async () => {
    const kit = createAccountTestKit();
    const theme = await kit.bubbleThemes.create(WARM);
    kit.clock.time = 2000;
    const replaced = await kit.bubbleThemes.replaceImage(theme.id, {
      image: png(100, 60), slice: { top: 10, right: 10, bottom: 10, left: 10 },
    });
    expect(replaced).toMatchObject({ width: 100, height: 60, slice: { top: 10, right: 10, bottom: 10, left: 10 }, updatedAt: 2000 });
    expect(replaced.url).not.toBe(theme.url);
    await expect(kit.bubbleThemes.replaceImage(theme.id, { image: png(20, 20) }))
      .rejects.toMatchObject({ code: 'invalid-bubble-theme' });
    const image = await kit.bubbleThemes.getImage(theme.id);
    expect(image).toMatchObject({ mime: 'image/png' });
    expect(await kit.bubbleThemes.getImage('missing')).toBeUndefined();
  });

  it('deletes the theme and clears account references', async () => {
    const kit = createAccountTestKit();
    const theme = await kit.bubbleThemes.create(WARM);
    const profile = await kit.accounts.register(registration);
    await kit.accounts.updateBubbleTheme(profile.id, theme.id);
    const removed = await kit.bubbleThemes.delete(theme.id);
    expect(removed.id).toBe(theme.id);
    expect(await kit.bubbleThemes.find(theme.id)).toBeUndefined();
    expect((await kit.accounts.getProfile(profile.id))?.bubbleThemeId).toBeNull();
    await expect(kit.bubbleThemes.delete(theme.id)).rejects.toMatchObject({ code: 'bubble-theme-not-found' });
    await expect(kit.bubbleThemes.update(theme.id, { name: '新名字' })).rejects.toMatchObject({ code: 'bubble-theme-not-found' });
    await expect(kit.bubbleThemes.replaceImage(theme.id, { image: png(10, 10) }))
      .rejects.toMatchObject({ code: 'bubble-theme-not-found' });
  });
});