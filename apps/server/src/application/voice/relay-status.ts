import { get as http } from 'node:http';
import { get as https } from 'node:https';
import { relayMetrics, type VoiceDashboard } from '@ticktale/protocol/voice';

type Result = VoiceDashboard['relay'];

export function relayMonitor(endpoint: string, tls?: { ca: Buffer; cert: Buffer; key: Buffer }) {
  const target = new URL('/status', endpoint.replace(/^ws/, 'http'));
  let pending: Promise<Result> | undefined;
  let sampled = -Infinity;
  function request(): Promise<Result> {
    const start = performance.now();
    return new Promise<Result>(resolve => {
      const req = (tls ? https : http)(target, { ...tls, signal: AbortSignal.timeout(2500) }, res => {
        if (res.statusCode !== 200) { res.resume(); resolve(null); return; }
        let data = '';
        res.on('data', part => {
          data += part;
          if (data.length > 4096) res.destroy();
        });
        res.on('end', () => {
          try {
            const stats = relayMetrics.parse(JSON.parse(data));
            resolve({ ...stats, rttMs: Math.round(performance.now() - start) });
          } catch { resolve(null); }
        });
        res.on('close', () => resolve(null));
        res.on('error', () => resolve(null));
      });
      req.on('error', () => resolve(null));
    }).catch(() => null);
  }
  return () => {
    if (!pending || performance.now() - sampled > 3000) {
      sampled = performance.now();
      pending = request();
    }
    return pending;
  };
}
