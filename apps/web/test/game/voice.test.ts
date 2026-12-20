import { expect, it, vi } from 'vitest';
import { Microphone } from '../../src/features/game/voice/microphone';

it('releases a late microphone grant after leaving without publishing it', async () => {
  const stop = vi.fn();
  let grant!: (stream: MediaStream) => void;
  const pending = new Promise<MediaStream>(resolve => { grant = resolve; });
  const mic = new Microphone(() => pending);
  const publish = vi.fn();
  const opening = mic.start(publish);
  mic.stop();
  grant({ getAudioTracks: () => [{ stop }], getTracks: () => [{ stop }] } as unknown as MediaStream);
  await opening;
  expect(stop).toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
});

it('releases a captured microphone when the server refuses to publish', async () => {
  const stop = vi.fn();
  const track = { stop };
  const mic = new Microphone(async () => ({ getAudioTracks: () => [track], getTracks: () => [track] } as unknown as MediaStream));
  await expect(mic.start(async () => { throw new Error('revoked'); })).rejects.toThrow('revoked');
  expect(stop).toHaveBeenCalledOnce();
});
