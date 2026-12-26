import { isIPv4 } from 'node:net';
import { Agent, get } from 'node:https';

const api = 'api.openai.com';
const resolver = 'https://dns.google/resolve?name=api.openai.com&type=A';
type RecordSet = { addresses: { address: string; family: 4 }[]; expiresAt: number };

/** The upstream gateway applies its normal public-address checks to the full answer set. */
export function parseApiAnswer(raw: string, now: number): RecordSet {
  const answer = JSON.parse(raw);
  if (answer.Status !== 0 || answer.TC !== false || answer.Question?.length !== 1
    || answer.Question[0]?.name !== api + '.' || answer.Question[0]?.type !== 1 || !Array.isArray(answer.Answer)) {
    throw Error('Unexpected DNS response');
  }
  let ttl = 300;
  const addresses: RecordSet['addresses'] = [];
  for (const row of answer.Answer) {
    if (row.type !== 1 || row.name !== api + '.' || !isIPv4(row.data)
      || !Number.isSafeInteger(row.TTL) || row.TTL < 0) throw Error('Invalid A record');
    ttl = Math.min(ttl, row.TTL);
    addresses.push({ address: row.data, family: 4 });
  }
  if (!addresses.length) throw Error('Missing A record');
  return { addresses, expiresAt: now + ttl * 1000 };
}

// Optional resolver for workstations where system DNS returns inconsistent addresses.
// This client receives only the constant hostname. Never share the model client, headers or credentials.
export function createApiLookup(signal: AbortSignal) {
  const agent = new Agent({ keepAlive: true, proxyEnv: process.env, maxSockets: 1 });
  signal.addEventListener('abort', () => agent.destroy(), { once: true });
  let cached: RecordSet | undefined;
  let pending: Promise<RecordSet> | undefined;
  function resolve(): Promise<RecordSet> {
    return new Promise((accept, reject) => {
      const request = get(resolver, { agent, rejectUnauthorized: true,
        signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]) }, response => {
        response.on('error', reject);
        if (response.statusCode !== 200) {
          response.resume();
          reject(Error('DNS resolution failed'));
          return;
        }
        let text = '';
        response.setEncoding('utf8');
        response.on('data', chunk => {
          text += chunk;
          if (text.length > 16_384) response.destroy(Error('Invalid DNS response size'));
        });
        response.on('end', () => {
          try { accept(parseApiAnswer(text, Date.now())); } catch (error) { reject(error); }
        });
      });
      request.on('error', reject);
    });
  }
  return async (host: string) => {
    if (host !== api) throw Error('Unexpected API hostname');
    signal.throwIfAborted();
    if (!cached || cached.expiresAt <= Date.now()) {
      pending ??= resolve().finally(() => { pending = undefined; });
      cached = await pending;
    }
    return cached.addresses;
  };
}
