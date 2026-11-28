import { useCallback, useEffect, useRef, useState } from 'react';
import { Cpu, RefreshCw } from 'lucide-react';
import { ReadState } from '../records/controls';
import { useArchiveRead } from '../records/useArchiveRead';
import { readGameAiUsage } from './llmTransport';
import './game-ai-usage.css';

const number = (value: number) => value.toLocaleString('en-US');
export function GameAiUsage({ gameId, live, onDenied }: { gameId: string; live: boolean; onDenied(): void }) {
  const load = useCallback(() => readGameAiUsage(gameId), [gameId]);
  const [pending, setPending] = useState(false);
  const read = useArchiveRead(load, live || pending, onDenied);
  const usage = read.data;
  useEffect(() => { setPending((usage?.pendingCount ?? 0) > 0); }, [usage?.pendingCount]);
  const wasLive = useRef(live);
  useEffect(() => {
    // 阶段与用量独立读取：终局时排队读取最终快照，不能直接停在上一轮结果。
    if (wasLive.current && !live) read.refresh();
    wasLive.current = live;
  }, [live, read.refresh]);
  const cacheRate = usage && usage.cacheReportedCount > 0 && usage.cacheEligibleInputTokens > 0
    ? new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 }).format(usage.cachedInputTokens / usage.cacheEligibleInputTokens) : '—';
  return <section className="game-ai-usage" aria-label="本局 AI 用量" aria-busy={read.loading}>
    <div className="game-ai-usage__heading"><h3><Cpu size={17} />本局 AI 用量</h3>
      <button aria-busy={read.loading} className="text-button refresh-button" type="button" disabled={read.loading} onClick={read.refresh}><RefreshCw className={read.loading ? 'spin' : undefined} size={14} />刷新用量</button></div>
    <ReadState loading={!usage && read.loading} error={read.error ? 'AI 用量读取失败，请重试。' : undefined} retry={read.refresh} />
    {usage && (usage.requestCount === 0 ? <p className="records-note">本局暂无 AI 调用记录。</p> : <>
      <dl className="game-ai-usage__metrics">
        <div><dt>Token 总计</dt><dd>{usage.usageReportedCount ? number(usage.inputTokens + usage.outputTokens) : '—'}</dd><small>输入 {usage.usageReportedCount ? number(usage.inputTokens) : '—'} · 输出 {usage.usageReportedCount ? number(usage.outputTokens) : '—'}</small></div>
        <div><dt>缓存命中率</dt><dd className="game-ai-usage__cache">{cacheRate}</dd><small>命中 {usage.cacheReportedCount ? number(usage.cachedInputTokens) : '—'} 输入 token</small></div>
        <div><dt>AI 调用</dt><dd>{number(usage.requestCount)}<span> 次</span></dd><small>成功 {usage.succeededCount} · 失败 {usage.failedCount} · 取消 {usage.cancelledCount} · 等待 {usage.pendingCount}</small></div>
      </dl>
      <p className="game-ai-usage__models">模型 <strong>{usage.models.join('、') || '未记录'}</strong></p>
      <p className="game-ai-usage__coverage">{usage.usageReportedCount} / {usage.requestCount} 次请求上报用量 · {usage.cacheReportedCount} / {usage.requestCount} 次请求上报缓存。{live ? '对局进行中，数据自动更新。' : usage.pendingCount > 0 ? '正在等待最后的 AI 请求回执。' : ''}</p>
      <p className="game-ai-usage__coverage">包含初次、修复和备用请求；缓存 token 已计入输入。命中率仅按已上报缓存的输入计算，历史或未上报数据不计为零。</p>
    </>)}
  </section>;
}
