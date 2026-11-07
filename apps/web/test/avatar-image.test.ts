// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { AVATAR_MAX_BYTES, encodeAvatar } from '../src/features/account/avatarImage';

const webp = (bytes: number) => `data:image/webp;base64,${'A'.repeat(Math.ceil(bytes / 3) * 4)}`;

describe('avatar compression', () => {
  it('keeps the highest quality when the result is small enough', () => {
    const canvas = document.createElement('canvas');
    const toDataURL = vi.spyOn(canvas, 'toDataURL').mockReturnValue(webp(16 * 1024));
    expect(encodeAvatar(canvas)).toBe(webp(16 * 1024));
    expect(toDataURL).toHaveBeenCalledTimes(1);
  });

  it('steps the quality down until the result fits the byte cap', () => {
    const canvas = document.createElement('canvas');
    const large = webp(AVATAR_MAX_BYTES + 1);
    const small = webp(32 * 1024);
    const toDataURL = vi.spyOn(canvas, 'toDataURL')
      .mockReturnValueOnce(large)
      .mockReturnValue(small);
    expect(encodeAvatar(canvas)).toBe(small);
    expect(toDataURL.mock.calls.map(call => call[1])).toEqual([0.82, 0.7]);
  });
});
