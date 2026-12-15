import { CompactGroup } from '../../shared/ui/CompactControls';
import { useEffect, useRef, useState } from 'react';
import { Activity, Cpu, HardDrive, MemoryStick, Network, RefreshCw, Server } from 'lucide-react';
import { LoadingDots } from '../../shared/ui/LoadingDots';
import type { AdminServerStatusDto } from '@ticktale/protocol';
import { HttpFailure } from '../../shared/network';
import { getServerStatus } from './remoteTransport';

const storageLabel: Record<AdminServerStatusDto['storage'], string> = {
  memory: '内存（重启后丢失）',
  pglite: '本地 PGlite',
  database: 'PostgreSQL + Redis',
};

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

function formatBytes(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 || Number.isInteger(value) ? 0 : 1)} ${BYTE_UNITS[unit]}`;
}

function formatDuration(seconds: number): string {
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  if (days > 0) return `${days} 天 ${hours} 小时`;
  if (hours > 0) return `${hours} 小时 ${minutes} 分钟`;
  if (minutes > 0) return `${minutes} 分钟`;
  return `${seconds} 秒`;
}

function formatTimestamp(value: number): string {
  const date = new Date(value);
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function percentOf(used: number, total: number): number {
  return total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0;
}

type LoadState =
  | { status: 'loading'; data?: AdminServerStatusDto }
  | { status: 'ready'; data: AdminServerStatusDto }
  | { status: 'error'; message: string; data?: AdminServerStatusDto };

export function ServerStatus() {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const reading = useRef(true);
  useEffect(() => {
    let active = true;
    reading.current = true;
    setState(current => ({ status: 'loading', data: 'data' in current ? current.data : undefined }));
    void getServerStatus().then(data => {
      if (!active) return;
      reading.current = false;
      setState({ status: 'ready', data });
    }, error => {
      if (!active) return;
      reading.current = false;
      const forbidden = error instanceof HttpFailure && error.status === 403;
      setState(current => ({
        status: 'error',
        data: !forbidden && 'data' in current ? current.data : undefined,
        message: forbidden
          ? '管理权限已失效，请重新登录管理员账号。'
          : '暂时无法读取服务器状态，请重试。',
      }));
    });
    return () => { active = false; };
  }, [revision]);
  const loading = state.status === 'loading';
  const data = 'data' in state ? state.data : undefined;
  function refresh() {
    if (reading.current) return;
    reading.current = true;
    setRevision(value => value + 1);
  }
  return <>
    <div className="status-toolbar">
      <div><h2>服务器状态</h2><p className="muted">进入页面时读取一次，查看最新状态请点击刷新。</p></div>
      <button type="button" className="button button--secondary refresh-button" disabled={loading} aria-busy={loading} onClick={refresh}>
        <RefreshCw className={loading ? 'spin' : undefined} size={16} />刷新
      </button>
    </div>
    {loading && !data && <LoadingDots label="正在读取服务器状态…" />}
    {state.status === 'error' && <div className="records-message" role="alert"><p>{state.message}</p><button type="button" className="button button--secondary" onClick={refresh}>重新加载</button></div>}
    {data && <StatusCards status={data} />}
  </>;
}

function StatusCards({ status }: { status: AdminServerStatusDto }) {
  const systemUsed = Math.max(0, status.memory.systemTotalBytes - status.memory.systemFreeBytes);
  const systemPercent = percentOf(systemUsed, status.memory.systemTotalBytes);
  const diskUsed = status.disk ? Math.max(0, status.disk.totalBytes - status.disk.availableBytes) : 0;
  const diskPercent = status.disk ? percentOf(diskUsed, status.disk.totalBytes) : 0;
  const cpuTimeSeconds = Math.round((status.cpu.processUserMs + status.cpu.processSystemMs) / 1000);
  return <div className="status-grid">
    <CompactGroup title="进程" summary={formatDuration(status.uptimeSeconds)}>
    <article className="status-card status-card--wide">
      <header><Server size={18} /><h3>进程</h3></header>
      <dl>
        <div><dt>已运行</dt><dd>{formatDuration(status.uptimeSeconds)}</dd></div>
        <div><dt>启动时间</dt><dd>{formatTimestamp(status.startedAt)}</dd></div>
        <div><dt>Node.js</dt><dd>{status.nodeVersion} · PID {status.pid}</dd></div>
        <div><dt>存储</dt><dd>{storageLabel[status.storage]}</dd></div>
      </dl>
    </article>
    </CompactGroup>
    <CompactGroup title="CPU" summary={status.cpu.averagePercent + '%'}>
    <article className="status-card">
      <header><Cpu size={18} /><h3>CPU</h3></header>
      <dl>
        <div><dt>逻辑核心</dt><dd>{status.cpu.cores}</dd></div>
        <div><dt>进程平均占用</dt><dd>{status.cpu.averagePercent}%</dd></div>
        <div><dt>负载 1 / 5 / 15 分钟</dt><dd>{status.cpu.load1.toFixed(2)} / {status.cpu.load5.toFixed(2)} / {status.cpu.load15.toFixed(2)}</dd></div>
        <div><dt>进程 CPU 时间</dt><dd>{formatDuration(cpuTimeSeconds)}</dd></div>
      </dl>
    </article>
    </CompactGroup>
    <CompactGroup title="进程内存" summary={formatBytes(status.memory.processRssBytes)}>
    <article className="status-card">
      <header><Activity size={18} /><h3>进程内存</h3></header>
      <dl>
        <div><dt>常驻内存 RSS</dt><dd>{formatBytes(status.memory.processRssBytes)}</dd></div>
        <div><dt>堆已用 / 总量</dt><dd>{formatBytes(status.memory.heapUsedBytes)} / {formatBytes(status.memory.heapTotalBytes)}</dd></div>
        <div><dt>堆外内存</dt><dd>{formatBytes(status.memory.externalBytes)}</dd></div>
      </dl>
    </article>
    </CompactGroup>
    <CompactGroup title="系统内存" summary={systemPercent + '%'}>
    <article className="status-card">
      <header><MemoryStick size={18} /><h3>系统内存</h3></header>
      <dl>
        <div><dt>已用 / 总量</dt><dd>{formatBytes(systemUsed)} / {formatBytes(status.memory.systemTotalBytes)}</dd></div>
        <div><dt>可用</dt><dd>{formatBytes(status.memory.systemFreeBytes)}</dd></div>
      </dl>
      <div className="status-meter" role="progressbar" aria-label="系统内存使用率" aria-valuemin={0} aria-valuemax={100} aria-valuenow={systemPercent}>
        <span style={{ width: `${systemPercent}%` }} />
      </div>
      <p className="status-hint">已用 {systemPercent}%</p>
    </article>
    </CompactGroup>
    <CompactGroup title="磁盘" summary={status.disk ? diskPercent + '%' : '不可用'}>
    <article className="status-card">
      <header><HardDrive size={18} /><h3>磁盘</h3></header>
      {status.disk ? <>
        <dl>
          <div><dt>已用 / 总量</dt><dd>{formatBytes(diskUsed)} / {formatBytes(status.disk.totalBytes)}</dd></div>
          <div><dt>可用</dt><dd>{formatBytes(status.disk.availableBytes)}</dd></div>
        </dl>
        <div className="status-meter" role="progressbar" aria-label="磁盘使用率" aria-valuemin={0} aria-valuemax={100} aria-valuenow={diskPercent}>
          <span style={{ width: `${diskPercent}%` }} />
        </div>
        <p className="status-hint">已用 {diskPercent}%（服务所在磁盘）</p>
      </> : <p className="status-hint">当前环境无法读取磁盘信息。</p>}
    </article>
    </CompactGroup>
    <CompactGroup title="网络" summary={status.network.interfaces.length + ' 个接口'}>
    <article className="status-card status-card--wide">
      <header><Network size={18} /><h3>网络</h3></header>
      {status.network.interfaces.length === 0
        ? <p className="status-hint">未发现网络接口。</p>
        : <ul className="status-network-list">
          {status.network.interfaces.map(iface => <li key={iface.name}>
            <div className="status-network-identity"><strong>{iface.name}</strong><span>{iface.internal ? '内部' : iface.up === null ? '状态未知' : iface.up ? '已启用' : '未启用'}</span></div>
            <div className="status-network-addresses">
              {iface.addresses.length === 0
                ? <span>无地址</span>
                : iface.addresses.map(address => <span key={`${address.family}-${address.address}`} title={address.cidr ?? undefined}>{address.address}</span>)}
            </div>
            <div className="status-network-traffic">
              {iface.receivedBytes === null || iface.sentBytes === null
                ? <span>无流量统计</span>
                : <><span>接收 {formatBytes(iface.receivedBytes)}</span><span>发送 {formatBytes(iface.sentBytes)}</span></>}
              {iface.receiveErrors !== null && iface.transmitErrors !== null && (iface.receiveErrors > 0 || iface.transmitErrors > 0)
                && <span className="status-network-errors">错误 {iface.receiveErrors} / {iface.transmitErrors}</span>}
            </div>
          </li>)}
        </ul>}
    </article>
    </CompactGroup>
  </div>;
}
