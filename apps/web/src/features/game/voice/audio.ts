// One AudioContext per joined device. Meters stay local, never in game snapshots.
export class VoiceAudio {
  private readonly ctx = new AudioContext();
  private readonly tracks = new Map<string, {
    source: MediaStreamAudioSourceNode; meter: AnalyserNode; gain: GainNode; sink?: HTMLAudioElement;
    samples: Float32Array<ArrayBuffer>; last: number;
  }>();
  private interval?: number;
  private active = '';

  constructor(private update: (speaking: string[]) => void, blocked: (value: boolean) => void) {
    this.ctx.onstatechange = () => blocked(this.ctx.state !== 'running');
    this.resume();
  }
  resume() { void this.ctx.resume().catch(() => {}); }
  get blocked() { return this.ctx.state !== 'running'; }

  attach(peer: string, track: MediaStreamTrack, volume: number, local = false) {
    this.remove(peer);
    const stream = new MediaStream([track]);
    // Chromium activates incoming WebRTC audio via a media element. Only Web Audio
    // outputs sound, so per-player gain also works on mobile browsers.
    const sink = local ? undefined : new Audio();
    if (sink) {
      sink.muted = true;
      sink.srcObject = stream;
      void sink.play().catch(() => {});
    }
    const source = this.ctx.createMediaStreamSource(stream);
    const meter = this.ctx.createAnalyser();
    meter.fftSize = 512;
    const gain = this.ctx.createGain();
    gain.gain.value = local ? 0 : volume;
    source.connect(meter).connect(gain).connect(this.ctx.destination);
    this.tracks.set(peer, { source, meter, gain, sink, samples: new Float32Array(meter.fftSize), last: -1000 });
    this.interval ??= window.setInterval(() => this.sample(), 100);
  }

  setVolume(peer: string, value: number) {
    this.tracks.get(peer)?.gain.gain.setTargetAtTime(value, this.ctx.currentTime, 0.01);
  }

  remove(peer: string) {
    const audio = this.tracks.get(peer);
    if (!audio) return;
    this.tracks.delete(peer);
    audio.source.disconnect();
    audio.meter.disconnect();
    audio.gain.disconnect();
    if (audio.sink) {
      audio.sink.pause();
      audio.sink.srcObject = null;
    }
    if (!this.tracks.size) {
      clearInterval(this.interval);
      this.interval = undefined;
      if (this.active) {
        this.active = '';
        this.update([]);
      }
    }
  }

  private sample() {
    const now = performance.now();
    const speaking: string[] = [];
    for (const [peer, t] of this.tracks) {
      t.meter.getFloatTimeDomainData(t.samples);
      let sum = 0;
      for (const value of t.samples) sum += value * value;
      if (sum / t.samples.length > 0.0002) t.last = now;
      if (now - t.last < 320) speaking.push(peer);
    }
    const key = speaking.join(',');
    if (key !== this.active) { this.active = key; this.update(speaking); }
  }

  close() {
    this.ctx.onstatechange = null;
    for (const peer of this.tracks.keys()) this.remove(peer);
    void this.ctx.close().catch(() => {});
  }
}
