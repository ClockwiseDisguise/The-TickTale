import { readFileSync } from 'node:fs';
import { cpus, freemem, totalmem } from 'node:os';

// Read host counters only. No per-peer samples, network addresses or audio leave this process.
function readProc(path: string) {
  if (process.platform !== 'linux') return '';
  try { return readFileSync(path, 'utf8'); } catch { return ''; }
}
function sample() {
  let idle = 0, total = 0;
  for (const { times } of cpus()) {
    idle += times.idle;
    total += times.user + times.nice + times.sys + times.idle + times.irq;
  }
  const counters = readProc('/proc/net/dev').split('\n').slice(2).flatMap(line => {
    const [device, values] = line.split(':');
    if (!values || device?.trim() === 'lo') return [];
    const bytes = Number(values.trim().split(/\s+/)[8]);
    return Number.isFinite(bytes) ? [bytes] : [];
  });
  return { at: performance.now(), idle, total, sent: counters.length ? counters.reduce((a, b) => a + b, 0) : null };
}

export function collectMetrics() {
  let before = sample();
  let cpuPercent: number | null = null;
  let outboundMbps: number | null = null;
  const timer = setInterval(() => {
    const now = sample();
    const total = now.total - before.total;
    cpuPercent = total > 0 ? Math.min(100, Math.max(0, 100 * (1 - (now.idle - before.idle) / total))) : null;
    outboundMbps = now.sent !== null && before.sent !== null && now.sent >= before.sent
      ? (now.sent - before.sent) * 8 / (now.at - before.at) / 1000 : null;
    before = now;
  }, 2000);
  timer.unref();
  return {
    read() {
      const available = /^MemAvailable:\s+(\d+)/m.exec(readProc('/proc/meminfo'))?.[1];
      const totalBytes = totalmem();
      return { cpuPercent, outboundMbps, totalBytes, usedBytes: Math.max(0, totalBytes - (available ? Number(available) * 1024 : freemem())) };
    },
    close() { clearInterval(timer); },
  };
}
