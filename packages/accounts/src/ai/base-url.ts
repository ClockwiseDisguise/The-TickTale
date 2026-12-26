import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { MAX_AI_BASE_URL_LENGTH } from '@ticktale/core';
import { AccountError } from '../errors.js';

/** 已知元数据主机名；解析后的地址仍须再过地址分类，名字黑名单只是第一道。 */
const METADATA_HOSTNAMES = new Set([
  'metadata.google.internal',
  'metadata.goog',
  'metadata.tencentyun.com',
  'instance-data',
]);

type AddressKind = 'metadata' | 'private' | 'public' | 'invalid';

/**
 * 仅对 http 放行的内网域名后缀：单标签主机名（如 ollama）、localhost、
 * mDNS 的 .local 与常见内网命名空间。公网域名必须使用 https。
 */
const INTERNAL_HOSTNAME_SUFFIXES = [
  'localhost', 'local', 'internal', 'intranet', 'lan', 'home', 'home.arpa', 'corp',
];

/**
 * 预设保存时校验：只做语法与字面地址检查。主机名到地址的映射会在请求时变化，
 * 出站前必须再调用 resolveAllowedAddresses 并按返回地址连接，避免 DNS rebinding。
 * 管理员预设可指向本机或内网模型；元数据与链路本地地址始终拒绝。
 * 明文 http 仅允许回环/私网 IP、localhost 与内网域名，公网主机必须使用 https。
 */
export function normalizeBaseUrl(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_AI_BASE_URL_LENGTH) throw invalidBaseUrl();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw invalidBaseUrl();
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password
    || url.search || url.hash) {
    throw invalidBaseUrl();
  }

  const hostname = normalizeHostname(url.hostname);
  if (!hostname) throw invalidBaseUrl();

  if (isIP(hostname) !== 0) {
    requireAddressAllowed(hostname);
    // 明文只允许回环与私网，避免 API key 经公网明文传输。
    if (url.protocol === 'http:' && classifyAddress(hostname) !== 'private') throw invalidBaseUrl();
  } else {
    if (isMetadataHostname(hostname)) throw invalidBaseUrl();
    if (url.protocol === 'http:' && !isInternalHostname(hostname)) throw invalidBaseUrl();
  }

  const normalized = `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  // URL 解析会百分号编码路径、punycode 化主机名，结果可能比输入更长；
  // 对外 schema 对 baseUrl 也有 2048 上限，超限的存量值会让回读变成 500。
  if (normalized.length > MAX_AI_BASE_URL_LENGTH) throw invalidBaseUrl();
  return normalized;
}

export type ModelAddressLookup = (hostname: string) => Promise<readonly { address: string }[]>;

/**
 * 出站前解析并校验目标地址，返回可用于固定连接的地址列表。
 * 调用方必须用返回的地址连接（或校验连接时的实际地址），不能再次独立解析。
 * 说书人 provider 发起请求前必须调用；预设在保存时只能做字面检查。
 */
export async function resolveAllowedAddresses(
  hostname: string,
  resolve: ModelAddressLookup = host => lookup(host, { all: true, verbatim: true }),
): Promise<readonly string[]> {
  const host = normalizeHostname(hostname);
  if (!host) throw invalidBaseUrl();

  if (isIP(host) !== 0) {
    requireAddressAllowed(host);
    return [host];
  }
  if (isMetadataHostname(host)) throw invalidBaseUrl();

  let records: readonly { address: string }[];
  try {
    records = await resolve(host);
  } catch (error) {
    // 保留底层 DNS 错误，便于区分解析失败与地址被拒绝。
    throw invalidBaseUrl(error);
  }
  if (records.length === 0) throw invalidBaseUrl();

  const addresses = [...new Set(records.map((record) => record.address))];
  for (const address of addresses) requireAddressAllowed(address);
  return addresses;
}

export async function resolveModelTarget(raw: string, lookup?: ModelAddressLookup) {
  const url = new URL(normalizeBaseUrl(raw));
  const addresses = await resolveAllowedAddresses(url.hostname, lookup);
  if (url.protocol === 'http:' && addresses.some(address => classifyAddress(address) !== 'private')) throw invalidBaseUrl();
  return { url, address: addresses[0]! };
}

function requireAddressAllowed(address: string): void {
  const kind = classifyAddress(address);
  if (kind === 'invalid' || kind === 'metadata') throw invalidBaseUrl();
}

function normalizeHostname(raw: string): string | undefined {
  let host = raw.trim().toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  const zone = host.indexOf('%');
  if (zone >= 0) host = host.slice(0, zone);
  while (host.endsWith('.')) host = host.slice(0, -1);
  return host.length > 0 ? host : undefined;
}

function isMetadataHostname(hostname: string): boolean {
  return METADATA_HOSTNAMES.has(hostname);
}

function isInternalHostname(hostname: string): boolean {
  // 单标签主机名通常由本地搜索域解析，按内网处理。
  if (!hostname.includes('.')) return true;
  return INTERNAL_HOSTNAME_SUFFIXES.some(
    (suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`),
  );
}

function classifyAddress(address: string): AddressKind {
  const family = isIP(address);
  if (family === 4) {
    const bytes = parseIpv4(address);
    return bytes ? classifyIpv4(bytes) : 'invalid';
  }
  if (family === 6) {
    const bytes = parseIpv6(address);
    return bytes ? classifyIpv6(bytes) : 'invalid';
  }
  return 'invalid';
}

function classifyIpv4(bytes: readonly number[]): AddressKind {
  const [a, b, c, d] = bytes as [number, number, number, number];
  // 元数据、链路本地、本网络、组播与保留段：即使放开私网也不允许。
  if (a === 0 || a >= 224 || (a === 169 && b === 254)) return 'metadata';
  if (a === 100 && b === 100 && c === 100 && d === 200) return 'metadata';
  if (a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19))) {
    return 'private';
  }
  return 'public';
}

function classifyIpv6(bytes: Uint8Array): AddressKind {
  if (isZero(bytes, 0, 16)) return 'metadata';
  if (isZero(bytes, 0, 15) && bytes[15] === 1) return 'private';
  // IPv4-mapped（::ffff:0:0/96）与已废弃的 IPv4-compatible（::/96）。
  if (isZero(bytes, 0, 10) && bytes[10] === 0xff && bytes[11] === 0xff) {
    return classifyIpv4([...bytes.slice(12)]);
  }
  // IPv4-translated（::ffff:0:0:0/96）把 0xffff 放在第 8-9 字节，与 mapped 不同。
  if (isZero(bytes, 0, 8) && bytes[8] === 0xff && bytes[9] === 0xff
    && bytes[10] === 0 && bytes[11] === 0) {
    return classifyIpv4([...bytes.slice(12)]);
  }
  if (isZero(bytes, 0, 12)) return classifyIpv4([...bytes.slice(12)]);
  // NAT64 与 6to4 内嵌 IPv4，必须拆出来按 IPv4 段判断。
  if (bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b
    && isZero(bytes, 4, 12)) {
    return classifyIpv4([...bytes.slice(12)]);
  }
  if (bytes[0] === 0x20 && bytes[1] === 0x02) return classifyIpv4([...bytes.slice(2, 6)]);
  if (bytes[0] === 0xfe && (bytes[1]! & 0xc0) === 0x80) return 'metadata';
  // AWS IPv6 元数据 fd00:ec2::254 落在 ULA 内，需在 fc00::/7 之前单独拦截。
  if (bytes[0] === 0xfd && bytes[1] === 0x00 && bytes[2] === 0x0e && bytes[3] === 0xc2
    && isZero(bytes, 4, 14) && bytes[14] === 0x02 && bytes[15] === 0x54) {
    return 'metadata';
  }
  if ((bytes[0]! & 0xfe) === 0xfc) return 'private';
  // 已废弃的 site-local fec0::/10 仍可能出现在内网。
  if (bytes[0] === 0xfe && (bytes[1]! & 0xc0) === 0xc0) return 'private';
  if (bytes[0] === 0xff) return 'metadata';
  return 'public';
}

function isZero(bytes: Uint8Array, start: number, end: number): boolean {
  for (let index = start; index < end; index += 1) {
    if (bytes[index] !== 0) return false;
  }
  return true;
}

function parseIpv4(address: string): number[] | undefined {
  const parts = address.split('.');
  if (parts.length !== 4) return undefined;
  const bytes: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return undefined;
    const value = Number(part);
    if (value > 255) return undefined;
    bytes.push(value);
  }
  return bytes;
}

function parseIpv6(address: string): Uint8Array | undefined {
  const doubleColon = address.indexOf('::');
  if (doubleColon >= 0 && address.indexOf('::', doubleColon + 2) >= 0) return undefined;

  const head = doubleColon >= 0 ? address.slice(0, doubleColon) : address;
  const tail = doubleColon >= 0 ? address.slice(doubleColon + 2) : '';
  const headGroups = parseIpv6Groups(head);
  const tailGroups = parseIpv6Groups(tail);
  if (!headGroups || !tailGroups) return undefined;

  const total = headGroups.length + tailGroups.length;
  if (doubleColon >= 0 ? total > 7 : total !== 8) return undefined;

  const groups = [...headGroups];
  if (doubleColon >= 0) {
    for (let index = 0; index < 8 - total; index += 1) groups.splice(headGroups.length + index, 0, 0);
  }
  groups.push(...tailGroups);

  const bytes = new Uint8Array(16);
  groups.forEach((group, index) => {
    bytes[index * 2] = group >> 8;
    bytes[index * 2 + 1] = group & 0xff;
  });
  return bytes;
}

function parseIpv6Groups(part: string): number[] | undefined {
  if (part === '') return [];
  const groups: number[] = [];
  for (const group of part.split(':')) {
    if (group.includes('.')) {
      const embedded = parseIpv4(group);
      if (!embedded) return undefined;
      groups.push((embedded[0]! << 8) | embedded[1]!, (embedded[2]! << 8) | embedded[3]!);
      continue;
    }
    if (!/^[0-9a-f]{1,4}$/i.test(group)) return undefined;
    groups.push(parseInt(group, 16));
  }
  return groups;
}

function invalidBaseUrl(cause?: unknown): AccountError {
  return new AccountError(
    'invalid-ai-preset',
    'AI preset address is invalid',
    cause === undefined ? undefined : { cause },
  );
}
