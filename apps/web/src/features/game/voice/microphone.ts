/** The permission prompt can outlive a room, tab or voice session. */
export class Microphone {
  private generation = 0;
  private track?: MediaStreamTrack;
  constructor(private capture = (deviceId?: string) => navigator.mediaDevices.getUserMedia({
    audio: { ...(deviceId && { deviceId: { exact: deviceId } }), channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video: false,
  })) {}

  async start(publish: (track: MediaStreamTrack) => Promise<void>, deviceId?: string) {
    this.stop();
    const generation = this.generation;
    const stream = await this.capture(deviceId);
    if (generation !== this.generation) {
      stream.getTracks().forEach(t => t.stop());
      return;
    }
    const track = stream.getAudioTracks()[0];
    if (!track) throw new Error('缺少麦克风音轨');
    this.track = track;
    try { await publish(track); }
    catch (error) {
      if (generation === this.generation) this.stop();
      throw error;
    }
  }

  stop() {
    this.generation++;
    this.track?.stop();
    this.track = undefined;
  }
}
