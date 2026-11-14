// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AVATAR_MAX_BYTES, encodeAvatar } from '../../src/features/account/avatarImage';

const webp = (bytes: number) => `data:image/webp;base64,${'A'.repeat(Math.ceil(bytes / 3) * 4)}`;
afterEach(() => vi.restoreAllMocks());

describe('avatar compression', () => {
  it('keeps the highest quality when the result is small enough', () => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 256;
    const toDataURL = vi.spyOn(canvas, 'toDataURL').mockReturnValue(webp(16 * 1024));
    expect(encodeAvatar(canvas)).toBe(webp(16 * 1024));
    expect(toDataURL).toHaveBeenCalledTimes(1);
  });

  it('steps the quality down until the result fits the byte cap', () => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 256;
    const large = webp(AVATAR_MAX_BYTES + 1);
    const small = webp(24 * 1024);
    const toDataURL = vi.spyOn(canvas, 'toDataURL')
      .mockReturnValueOnce(large)
      .mockReturnValue(small);
    expect(encodeAvatar(canvas)).toBe(small);
    expect(toDataURL.mock.calls.map(call => call[1])).toEqual([0.82, 0.7]);
  });

  it('downsizes a detailed avatar when quality reduction alone cannot fit 32 KiB', () => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 256;
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function (this: HTMLCanvasElement) {
      return webp(this.width > 192 ? 48 * 1024 : 24 * 1024);
    });
    expect(encodeAvatar(canvas)).toBe(webp(24 * 1024));
    expect(drawImage).toHaveBeenCalledWith(canvas, 0, 0, 192, 192);
    expect(canvas.width).toBe(256);
  });

  it('never uploads an oversized result when even the smallest fallback fails', () => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 256;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage() {} } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(webp(80 * 1024));
    expect(() => encodeAvatar(canvas)).toThrow(/头像.*压缩/);
  });

  it('rejects an unavailable canvas encoding instead of saving an invalid image', () => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 256;
    vi.spyOn(canvas, 'toDataURL').mockReturnValue('data:,');
    expect(() => encodeAvatar(canvas)).toThrow(/头像/);
  });
});
