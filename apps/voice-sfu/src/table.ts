import type { types } from 'mediasoup';
import { WebSocket } from 'ws';
import { voiceControl, type VoiceControl, type VoiceMedia } from '@ticktale/protocol/voice';

interface Peer {
  id: string;
  recv: types.WebRtcTransport;
  send?: types.WebRtcTransport;
  caps?: types.RtpCapabilities;
  mic?: types.Producer;
  subscriptions: Map<string, types.Consumer>;
}

function describe(t: types.WebRtcTransport) {
  return { id: t.id, iceParameters: t.iceParameters, iceCandidates: t.iceCandidates, dtlsParameters: t.dtlsParameters };
}

/** Each authenticated control socket owns a router. No cross-table producer registry. */
export async function serveTable(link: WebSocket, worker: types.Worker, webRtcServer: types.WebRtcServer) {
  const peers = new Map<string, Peer>();
  let expires = Date.now() + 3500;
  let closed = false;
  const lease = setInterval(() => { if (Date.now() > expires) close(); }, 250);
  let router: types.Router | undefined;
  function close() {
    if (closed) return;
    closed = true;
    clearInterval(lease);
    router?.close();
    peers.clear();
    link.terminate();
  }
  link.on('close', close);
  link.on('error', close);
  const ready = worker.createRouter({ mediaCodecs: [
    { kind: 'audio', mimeType: 'audio/opus', clockRate: 48000, channels: 2, parameters: { useinbandfec: 1 } },
  ] }).then(r => { router = r; if (closed) r.close(); }, close);

  function deliver(peer: string, message: VoiceMedia) {
    if (link.readyState !== WebSocket.OPEN || link.bufferedAmount > 1024 * 1024) return close();
    link.send(JSON.stringify({ peer, message }));
  }

  function leave(id: string) {
    const p = peers.get(id);
    if (!p) return;
    peers.delete(id);
    p.recv.close();
    p.send?.close();
    p.subscriptions.clear();
  }
  function fail(id: string) {
    leave(id);
    deliver(id, { type: 'failed' });
  }

  async function subscribe(p: Peer, source: Peer) {
    const producer = source.mic;
    if (!producer || !p.caps || p === source || !router) return;
    const producerId = producer.id;
    try {
      if (!router.canConsume({ producerId, rtpCapabilities: p.caps })) throw new Error('Unsupported audio');
      const c = await p.recv.consume({ producerId, rtpCapabilities: p.caps, paused: true });
      if (c.closed || source.mic !== producer || !peers.has(p.id) || producer.closed) { c.close(); return; }
      p.subscriptions.set(c.id, c);
      c.on('producerclose', () => {
        p.subscriptions.delete(c.id);
        if (peers.has(p.id)) deliver(p.id, { type: 'closed', consumerId: c.id });
      });
      deliver(p.id, { type: 'consumer', source: source.id, producerId, consumerId: c.id, rtpParameters: { ...c.rtpParameters } });
    } catch {
      if (!closed && peers.has(p.id)) fail(p.id);
    }
  }

  async function handle(cmd: Exclude<VoiceControl, { action: 'renew' }>) {
    if (!router || closed) return;
    const id = cmd.peer;
    if (cmd.action === 'leave') return leave(id);
    const reply = (data: Record<string, unknown> = {}) => deliver(id, { type: 'result', id: cmd.id, data });
    if (cmd.action === 'join') {
      if (peers.has(id) || peers.size >= 64) return fail(id);
      const recv = await router.createWebRtcTransport({ webRtcServer });
      const p: Peer = { id, recv, subscriptions: new Map() };
      peers.set(id, p);
      if (cmd.canSpeak) p.send = await router.createWebRtcTransport({ webRtcServer });
      for (const transport of [p.recv, p.send]) transport?.on('dtlsstatechange', state => {
        if ((state === 'closed' || state === 'failed') && peers.has(id)) fail(id);
      });
      return reply({ capabilities: router.rtpCapabilities, recv: describe(recv), send: p.send && describe(p.send) });
    }
    const p = peers.get(id);
    if (!p) return fail(id);
    switch (cmd.action) {
      case 'connect': {
        const transport = p[cmd.direction];
        if (!transport) return fail(id);
        await transport.connect({ dtlsParameters: cmd.dtlsParameters as types.DtlsParameters });
        break;
      }
      case 'listen':
        if (p.caps) return fail(id);
        p.caps = cmd.rtpCapabilities as types.RtpCapabilities;
        await Promise.all([...peers.values()].map(source => subscribe(p, source)));
        break;
      case 'produce': {
        if (!p.send || p.mic || !p.caps) return fail(id);
        const rtpParameters = cmd.rtpParameters as types.RtpParameters;
        if (rtpParameters.codecs?.length !== 1 || rtpParameters.codecs[0]?.mimeType.toLowerCase() !== 'audio/opus'
            || rtpParameters.encodings?.length !== 1) return fail(id);
        p.mic = await p.send.produce({ kind: 'audio', rtpParameters });
        reply({ producerId: p.mic.id });
        await Promise.all([...peers.values()].map(target => subscribe(target, p)));
        return;
      }
      case 'resume':
        // A producer may already have muted while the browser set up the receiver.
        await p.subscriptions.get(cmd.consumerId)?.resume();
        break;
      case 'mute':
        p.mic?.close();
        p.mic = undefined;
        break;
    }
    reply();
  }

  let chain = ready;
  let pending = 0;
  link.on('message', (data, binary) => {
    try {
      if (closed || binary || pending >= 256) return close();
      const cmd = voiceControl.parse(JSON.parse(data.toString()));
      if (cmd.action === 'renew') { expires = Date.now() + 3500; return; }
      pending++;
      chain = chain.then(() => handle(cmd)).catch(() => fail(cmd.peer)).finally(() => { pending--; });
    } catch { close(); }
  });
}
