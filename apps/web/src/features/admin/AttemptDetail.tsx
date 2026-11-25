import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, Download } from 'lucide-react';
import type { LlmRequestMetadataDto } from '@ticktale/protocol';
import { ReadState, time } from '../records/controls';
import { accessDenied, useArchiveRead } from '../records/useArchiveRead';
import { readAttempt } from './llmTransport';

export const transportStatus = { pending: '等待响应', succeeded: '成功', failed: '失败', cancelled: '已取消' };
const parseStatus = { pending: '等待解析', succeeded: '成功', failed: '失败', skipped: '已跳过' };
const executionStatus = { unknown: '未确认', accepted: '已采纳', rejected: '已拒绝', cancelled: '已取消', expired: '执行已超时', silent: '静默或跳过' };
const kind = { initial: '初次请求', repair: '修复请求', fallback: '备用请求' };
const json = (value: unknown) => value == null ? null : JSON.stringify(value, null, 2);
function Body({ title, value }: { title: string; value: string | null }) {
  return <section className="trace-body"><h3>{title}</h3>{value === null ? <p className="records-note">暂无记录</p>
    : <pre tabIndex={0} aria-label={title}>{value === '' ? '（空字符串）' : value}</pre>}</section>;
}
export function AttemptDetail({ id, metadata, back, onGame, onDenied, authorized }: {
  id: string; metadata?: LlmRequestMetadataDto; back(): void; onGame(id: string): void; onDenied(): void; authorized(): boolean;
}) {
  const [expiryReceipt, setExpiryReceipt] = useState<LlmRequestMetadataDto>();
  const expired = expiryReceipt ?? (metadata?.expired ? metadata : undefined);
  // Expiry is irreversible. Retiring the body loader also invalidates its in-flight reads.
  const load = useCallback(() => expired ? Promise.resolve(undefined) : readAttempt(id), [expired, id]);
  const [live, setLive] = useState(true);
  const read = useArchiveRead(load, live && !expired, onDenied);
  const detail = read.data;
  const attempt = expired ?? detail;
  const bodyExpired = useRef(false);
  useLayoutEffect(() => {
    const receipt = expired ?? (detail?.expired ? detail : undefined);
    if (receipt) { bodyExpired.current = true; setExpiryReceipt(receipt); }
  }, [expired, detail]);
  const opened = useRef(Date.now());
  const signature = metadata ? JSON.stringify(metadata) : '';
  const lastSignature = useRef(signature);
  useEffect(() => {
    if (!attempt) return;
    // A failed HTTP response can acquire its raw body after status and usage have settled.
    if (attempt.status === 'pending' || lastSignature.current !== signature) opened.current = Date.now();
    setLive(!attempt.expired && (attempt.status === 'pending' || Date.now() - opened.current < 30_000));
    if (lastSignature.current !== signature && !read.loading) {
      lastSignature.current = signature;
      read.refresh();
    }
  }, [attempt, signature, read.loading, read.refresh]);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState('');
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function download() {
    setDownloading(true); setDownloadError('');
    try {
      const exported = await readAttempt(id, true);
      if (!mounted.current || !authorized()) return;
      if (exported.expired) setExpiryReceipt(exported);
      if (bodyExpired.current && !exported.expired) { setDownloadError('调试正文已到期，请重新下载元数据。'); return; }
      const url = URL.createObjectURL(new Blob([JSON.stringify(exported, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url; link.download = 'llm-' + id + '.json'; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      if (!mounted.current) return;
      if (accessDenied(error)) onDenied();
      else setDownloadError('下载失败，请重试。');
    } finally { if (mounted.current) setDownloading(false); }
  }
  return <section className="archive-workspace"><button type="button" className="back-link" autoFocus onClick={back}><ArrowLeft size={16} />返回请求列表</button>
    <ReadState loading={!attempt && read.loading} error={read.error} retry={read.refresh} />
    {attempt && <>
      <div className="records-toolbar"><h2>请求详情</h2><button type="button" className="button button--secondary" disabled={downloading}
        onClick={() => void download()}><Download size={16} />{downloading ? '正在下载…' : '下载 JSON'}</button></div>
      {downloadError && <p className="form-error" role="alert">{downloadError}</p>}
      <p className="archive-summary"><strong>{attempt.model}</strong> · {attempt.task} · {kind[attempt.kind]}</p>
      <dl className="archive-facts">{Object.entries({
        '传输状态': transportStatus[attempt.status], '解析状态': parseStatus[attempt.parseStatus], '执行状态': executionStatus[attempt.executionStatus],
        '请求 ID': attempt.requestId, '尝试 ID': id, '房间 ID': attempt.roomId, '对局 ID': attempt.gameId,
        '操作者': (attempt.actorKind === 'player' ? '玩家 · ' : '说书人 · ') + attempt.actorId,
        '座位 / 角色': (attempt.seat ?? '—') + ' / ' + (attempt.roleId ?? '—'), '对局天数': attempt.day,
        '开始时间': time(attempt.startedAt), '完成时间': attempt.completedAt === null ? '—' : time(attempt.completedAt),
        '耗时': attempt.durationMs === null ? '—' : attempt.durationMs + ' ms',
        '输入 / 输出 Token': attempt.usage ? attempt.usage.inputTokens + ' / ' + attempt.usage.outputTokens : '未报告',
        '提示词摘要': attempt.promptDigest ?? '—', '内容摘要': attempt.contentDigest ?? '—',
      }).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <button className="text-button" type="button" onClick={() => onGame(attempt.gameId)}>查看对应对局</button>
      {attempt.expired || !detail ? <p className="records-message">调试正文已到期，仅保留请求元数据。</p> : <>
        <Body title="完整请求体" value={detail.requestBody} /><Body title="原始响应体" value={detail.responseBody} />
        <Body title="模型回复" value={detail.responseText} /><Body title="解析结果" value={json(detail.parsedResult)} />
        <Body title="执行结果" value={json(detail.executionResult)} /><Body title="错误信息" value={json(detail.error)} />
      </>}
    </>}
  </section>;
}
