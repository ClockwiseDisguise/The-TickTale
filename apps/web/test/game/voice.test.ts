import { expect, it, vi } from 'vitest';
import { VoiceAudio } from '../../src/features/game/voice/audio';
import { Microphone } from '../../src/features/game/voice/microphone';

it('stops sampling an empty channel and resumes when a track returns', () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('MediaStream', class {});
  class Node {
    connect(next: Node) { return next; }
    disconnect() {}
  }
  vi.stubGlobal('AudioContext', class {
    async resume() {}
    async close() {}
    createGain() { return Object.assign(new Node(), { gain: { value: 0 } }); }
    createMediaStreamSource() { return new Node(); }
    createAnalyser() {
      return Object.assign(new Node(), { getFloatTimeDomainData: (samples: Float32Array) => samples.fill(0.3) });
    }
  });
  try {
    const update = vi.fn();
    const audio = new VoiceAudio(update, () => {});
    expect(vi.getTimerCount()).toBe(0);
    for (const peer of ['first', 'next']) {
      audio.attach(peer, {} as MediaStreamTrack, 0, true);
      vi.advanceTimersByTime(200);
      expect(update).toHaveBeenLastCalledWith([peer]);
      audio.remove(peer);
      expect(update).toHaveBeenLastCalledWith([]);
      expect(vi.getTimerCount()).toBe(0);
    }
    audio.attach('last', {} as MediaStreamTrack, 0, true);
    audio.close();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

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
