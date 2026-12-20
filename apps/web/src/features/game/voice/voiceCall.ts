import type { types } from 'mediasoup-client';
import type { VoiceEvent } from '@ticktale/protocol/voice';
import { VoiceAudio } from './audio';
import { Microphone } from './microphone';
import { VoiceSignal } from './signal';

export interface CallState {
  status: 'idle' | 'joining' | 'joined';
  mic: 'off' | 'opening' | 'on';
  self: string;
  canSpeak: boolean;
  members: { peer: string; accountId: string }[];
  speaking: string[];
  volumes: Record<string, number>;
  blocked: boolean;
  error?: string;
  interrupted?: boolean;
}
export const idle: CallState = { status: 'idle', mic: 'off', self: '', canSpeak: false, members: [], speaking: [], volumes: {}, blocked: false };

export class VoiceCall {
  private state = idle;
  private signal?: VoiceSignal;
  private audio?: VoiceAudio;
  private mic = new Microphone();
  private sender?: types.Transport;
  private receiver?: types.Transport;
  private producer?: types.Producer;
  private consumers = new Map<string, { source: string; consumer?: types.Consumer }>();
  private closed = false;
  private capture = 0;
  private lastVolumes = new Map<string, number>();

  constructor(private publish: (state: CallState) => void, readonly callId?: string) {}
  private patch(change: Partial<CallState>) {
    if (!this.closed) this.publish(this.state = { ...this.state, ...change });
  }

  async join(roomId: string) {
    this.patch({ status: 'joining' });
    try {
      this.audio = new VoiceAudio(speaking => this.patch({ speaking }), blocked => this.patch({ blocked }));
      const signal = this.signal = new VoiceSignal(e => this.event(e), (reason, interrupted) => this.close(reason, interrupted));
      const [media, data] = await Promise.all([import('mediasoup-client'), signal.request({ action: 'join', roomId, callId: this.callId })]);
      if (this.closed) return;
      const device = new media.Device();
      await device.load({ routerRtpCapabilities: data.capabilities as types.RtpCapabilities });
      if (this.closed) return;
      this.receiver = device.createRecvTransport(data.recv as types.TransportOptions);
      this.wire(this.receiver, 'recv');
      if (data.send && device.canProduce('audio')) {
        this.sender = device.createSendTransport(data.send as types.TransportOptions);
        this.wire(this.sender, 'send');
        this.sender.on('produce', ({ rtpParameters }, ok, fail) => {
          signal.request({ action: 'produce', rtpParameters: { ...rtpParameters } })
            .then(r => ok({ id: String(r.producerId) }), fail);
        });
      }
      await signal.request({ action: 'listen', rtpCapabilities: { ...device.recvRtpCapabilities } });
      this.patch({ status: 'joined', canSpeak: !!this.sender, blocked: this.audio.blocked });
    } catch { this.close('语音暂时无法连接，请检查网络后重试'); }
  }

  private wire(transport: types.Transport, direction: 'send' | 'recv') {
    transport.on('connect', ({ dtlsParameters }, ok, fail) => {
      this.signal!.request({ action: 'connect', direction, dtlsParameters: { ...dtlsParameters } }).then(() => ok(), fail);
    });
    transport.on('connectionstatechange', state => {
      if (state === 'failed' || state === 'disconnected') this.close('语音网络中断，请重新加入', true);
    });
  }
  private event(message: VoiceEvent) {
    if (message.type === 'roster') {
      const peers = new Set(message.members.map(m => m.peer));
      const volumes = Object.fromEntries(Object.entries(this.state.volumes).filter(([peer]) => peers.has(peer)));
      for (const peer of this.lastVolumes.keys()) if (!peers.has(peer)) this.lastVolumes.delete(peer);
      this.patch({ self: message.self, members: message.members, canSpeak: message.canSpeak && !!this.sender, volumes });
    } else if (message.type === 'consumer') {
      void this.receive(message).catch(() => this.close('无法收听语音，请重新加入'));
    } else if (message.type === 'closed') {
      const entry = this.consumers.get(message.consumerId);
      this.consumers.delete(message.consumerId);
      if (entry) {
        entry.consumer?.close();
        this.audio?.remove(entry.source);
      }
    }
  }
  private async receive(message: Extract<VoiceEvent, { type: 'consumer' }>) {
    const { consumerId: id, producerId, source } = message;
    const entry: { source: string; consumer?: types.Consumer } = { source };
    this.consumers.set(id, entry);
    const consumer = await this.receiver!.consume({ id, producerId, kind: 'audio', rtpParameters: message.rtpParameters as types.RtpParameters });
    if (this.closed || !this.consumers.has(id)) { consumer.close(); return; }
    entry.consumer = consumer;
    this.audio!.attach(source, consumer.track, this.state.volumes[source] ?? 1);
    await this.signal!.request({ action: 'resume', consumerId: id });
  }

  resumeAudio() { this.audio?.resume(); }
  toggleVolume(peer: string) {
    this.volume(peer, this.state.volumes[peer] === 0 ? this.lastVolumes.get(peer) ?? 1 : 0);
  }
  volume(peer: string, value: number) {
    if (value > 0) this.lastVolumes.set(peer, value);
    this.audio?.setVolume(peer, value);
    this.patch({ volumes: { ...this.state.volumes, [peer]: value } });
  }

  async unmute(deviceId?: string) {
    const sender = this.sender;
    if (this.closed || !sender || this.state.mic !== 'off' || this.state.status !== 'joined') return;
    const attempt = ++this.capture;
    this.patch({ mic: 'opening', error: undefined });
    try {
      await this.mic.start(async track => {
        track.onended = track.onmute = () => { if (attempt === this.capture) this.mute(); };
        const producer = await sender.produce({
          track, stopTracks: false, codecOptions: { opusStereo: false, opusDtx: true, opusFec: true, opusMaxAverageBitrate: 24000 },
        });
        if (this.closed || this.capture !== attempt) {
          producer.close();
          if (!this.closed) await this.stopProducer();
          return;
        }
        this.producer = producer;
        this.audio!.attach(this.state.self, track, 0, true);
        this.patch({ mic: 'on' });
      }, deviceId);
    } catch (error) {
      if (this.closed || attempt !== this.capture) return;
      this.mute();
      this.patch({ error: error instanceof DOMException && error.name === 'NotAllowedError'
        ? '麦克风权限未开启，仍可收听' : '无法使用麦克风，请检查设备后重试' });
    }
  }
  private async stopProducer() {
    try { await this.signal?.request({ action: 'mute' }); }
    catch { this.close('语音连接中断，请重新加入'); }
  }
  mute() {
    if (this.state.mic === 'off') return;
    this.capture++;
    this.mic.stop();
    this.audio?.remove(this.state.self);
    if (this.producer) {
      this.producer.close();
      this.producer = undefined;
      void this.stopProducer();
    }
    this.patch({ mic: 'off' });
  }

  close(error?: string, interrupted = false) {
    if (this.closed) return;
    this.closed = true;
    this.mic.stop();
    this.signal?.close();
    this.audio?.close();
    this.sender?.close();
    this.receiver?.close();
    this.consumers.clear();
    this.publish({ ...idle, error, interrupted: interrupted && !this.callId && this.state.status === 'joined' });
  }
}
