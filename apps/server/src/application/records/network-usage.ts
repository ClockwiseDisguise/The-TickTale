import { AsyncLocalStorage } from 'node:async_hooks';
import { createHmac, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import type { IncomingMessage } from 'node:http';
import type { ModeUsageRepository } from '@ticktale/persistence';

type RequestSource = Pick<IncomingMessage, 'headers'> & { socket: { remoteAddress?: string } };
type Network = { network: string; masked: string };
const context = new AsyncLocalStorage<Network | undefined>();
export const currentNetwork = () => context.getStore();

function normalize(raw: string | undefined): string | undefined {
  if (!raw || raw.includes('%')) return;
  const family = isIP(raw);
  if (family === 4) return raw;
  if (family !== 6) return;
  const address = new URL('http://[' + raw + ']/').hostname.slice(1, -1);
  const mapped = /^::ffff:([a-f0-9]+):([a-f0-9]+)$/.exec(address);
  if (!mapped) return address;
  return [mapped[1]!, mapped[2]!].flatMap(part => {
    const n = parseInt(part, 16);
    return [n >> 8, n & 255];
  }).join('.');
}
const local = (ip?: string) => ip === '::1' || ip?.startsWith('127.');
export function identifyNetwork(request: RequestSource, secret: string, loopbackProxy: boolean): Network | undefined {
  const peer = normalize(request.socket.remoteAddress);
  // 仅限绑定回环的服务，且请求确实来自本机反代。Nginx 用 $remote_addr 覆盖 X-Real-IP。
  const header = request.headers['x-real-ip'];
  const ip = local(peer) ? loopbackProxy && typeof header === 'string' ? normalize(header) : undefined : peer;
  if (!ip || local(ip) || ip === '::' || ip === '0.0.0.0') return;
  const masked = ip.includes(':') ? ip.split(':').slice(0, 2).map(v => v || '0').join(':') + ':*:*'
    : ip.split('.').slice(0, 2).join('.') + '.*.*';
  const network = createHmac('sha256', secret).update('usage-ip/v1/' + ip).digest('hex').slice(0, 32);
  return { network, masked };
}

export async function networkContext(repository: ModeUsageRepository, host: string) {
  const secret = await repository.networkKey(randomBytes(32).toString('hex'));
  const loopbackProxy = local(normalize(host)) || host === 'localhost';
  const sources = new WeakMap<RequestSource, Network | undefined>();
  return function run<T>(request: RequestSource, task: () => T): T {
    // WebSocket 的每条消息使用各自握手的来源，同一账号并行连接互不覆盖。
    if (!sources.has(request)) sources.set(request, identifyNetwork(request, secret, loopbackProxy));
    return context.run(sources.get(request), task);
  };
}
