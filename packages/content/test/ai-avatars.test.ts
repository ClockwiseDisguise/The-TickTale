import { readdir, stat } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { AI_AVATAR_IDS, aiAvatarUrl } from '../src/ai-avatars.js';

it('serves only numbered avatar assets and has a real file for every catalogue entry', async () => {
  const directory = new URL('../../../public/persona-avatar/', import.meta.url);
  const files = (await readdir(directory)).filter(name => /\.(?:jpg|webp)$/u.test(name));
  expect(files.every(name => /^\d+\.(?:jpg|webp)$/u.test(name))).toBe(true);
  expect(new Set(AI_AVATAR_IDS).size).toBe(11);
  expect(files.length).toBe(AI_AVATAR_IDS.length);
  for (const id of AI_AVATAR_IDS) {
    const path = aiAvatarUrl(id);
    expect(path).toMatch(/^\/persona-avatar\/\d+\.(?:jpg|webp)$/u);
    expect((await stat(new URL('../../../public' + path, import.meta.url))).size).toBeGreaterThan(0);
  }
  expect(aiAvatarUrl(11)).toBe('/persona-avatar/11.webp');
  expect(aiAvatarUrl(undefined)).toBeUndefined();
  expect(aiAvatarUrl(0)).toBeUndefined();
  expect(aiAvatarUrl(999)).toBeUndefined();
});
