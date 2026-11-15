import { readFileSync, statfsSync } from 'node:fs';
import { availableParallelism, freemem, loadavg, networkInterfaces, totalmem } from 'node:os';
import type { AdminServerStatusDto } from '@ticktale/protocol';
import type { StorageKind } from '../config/env.js';

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function toSafeNumber(value: bigint): number {
  const max = BigInt(Number.MAX_SAFE_INTEGER);
  return Number(value > max ? max : value);
}

function readDisk(): AdminServerStatusDto['disk'] {
  try {
    const stats = statfsSync(process.cwd(), { bigint: true });
    return {
      totalBytes: toSafeNumber(stats.blocks * stats.bsize),
      freeBytes: toSafeNumber(stats.bfree * stats.bsize),
      availableBytes: toSafeNumber(stats.bavail * stats.bsize),
    };
  } catch {
    return null;
  }
}

interface InterfaceCounters {
  readonly receivedBytes: number;
  readonly sentBytes: number;
  readonly receiveErrors: number;
  readonly transmitErrors: number;
}

function readInterfaceCounters(): Map<string, InterfaceCounters> | null {
  let content: string;
  try {
    content = readFileSync('/proc/net/dev', 'utf8');
  } catch {
    return null;
  }
  const counters = new Map<string, InterfaceCounters>();
  for (const line of content.split('\n').slice(2)) {
    const separator = line.indexOf(':');
    if (separator < 0) continue;
    const name = line.slice(0, separator).trim();
    const fields = line.slice(separator + 1).trim().split(/\s+/);
    if (!name || fields.length < 16) continue;
    const [receivedBytes = 0, , receiveErrors = 0, , , , , , sentBytes = 0, , transmitErrors = 0] = fields.map(Number);
    counters.set(name, { receivedBytes, sentBytes, receiveErrors, transmitErrors });
  }
  return counters;
}

function readInterfaceState(name: string): boolean | null {
  if (process.platform !== 'linux' || !/^[A-Za-z0-9_.@-]+$/.test(name)) return null;
  try {
    const state = readFileSync(`/sys/class/net/${name}/operstate`, 'utf8').trim();
    return state === 'up' ? true : state === 'unknown' ? null : false;
  } catch {
    return null;
  }
}

function readNetwork(): AdminServerStatusDto['network'] {
  const counters = readInterfaceCounters();
  const interfaces: AdminServerStatusDto['network']['interfaces'] = [];
  for (const [name, addresses] of Object.entries(networkInterfaces())) {
    if (!addresses || addresses.length === 0) continue;
    const counter = counters?.get(name);
    interfaces.push({
      name,
      internal: addresses.some(address => address.internal),
      up: readInterfaceState(name),
      mac: addresses.find(address => address.mac !== '00:00:00:00:00:00')?.mac ?? null,
      addresses: addresses.slice(0, 16).map(address => ({
        family: address.family === 'IPv6' ? 'IPv6' as const : 'IPv4' as const,
        address: address.address,
        cidr: address.cidr ?? null,
      })),
      receivedBytes: counter?.receivedBytes ?? null,
      sentBytes: counter?.sentBytes ?? null,
      receiveErrors: counter?.receiveErrors ?? null,
      transmitErrors: counter?.transmitErrors ?? null,
    });
  }
  interfaces.sort((left, right) => Number(left.internal) - Number(right.internal) || left.name.localeCompare(right.name));
  return { interfaces };
}

/** 每次请求现算，不使用定时采样；后台只在打开页面或手动刷新时读取。 */
export function readServerStatus(storage: StorageKind): AdminServerStatusDto {
  const uptimeSeconds = Math.max(0, Math.round(process.uptime()));
  const cpu = process.cpuUsage();
  const processUserMs = Math.round(cpu.user / 1000);
  const processSystemMs = Math.round(cpu.system / 1000);
  const [load1 = 0, load5 = 0, load15 = 0] = loadavg();
  const memory = process.memoryUsage();
  const systemTotalBytes = totalmem();
  const systemFreeBytes = freemem();
  return {
    startedAt: Date.now() - uptimeSeconds * 1000,
    uptimeSeconds,
    nodeVersion: process.version,
    pid: process.pid,
    storage,
    cpu: {
      cores: availableParallelism(),
      load1: round(load1, 2),
      load5: round(load5, 2),
      load15: round(load15, 2),
      processUserMs,
      processSystemMs,
      averagePercent: uptimeSeconds > 0
        ? round(((processUserMs + processSystemMs) / (uptimeSeconds * 1000)) * 100, 1)
        : 0,
    },
    memory: {
      processRssBytes: memory.rss,
      heapUsedBytes: memory.heapUsed,
      heapTotalBytes: memory.heapTotal,
      externalBytes: memory.external,
      systemTotalBytes,
      systemFreeBytes,
    },
    disk: readDisk(),
    network: readNetwork(),
  };
}