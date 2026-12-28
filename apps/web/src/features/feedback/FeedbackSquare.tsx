import { useEffect, useState } from 'react';
import { Plus, RefreshCw, ThumbsUp } from 'lucide-react';
import { feedbackKinds, feedbackStatuses, type FeedbackAction, type FeedbackPage } from '@ticktale/protocol';
import { http, HttpFailure } from '../../shared/http';
import { AccountPageHeader } from '../../shared/ui/AccountPageHeader';
import './feedback.css';

type Kind = keyof typeof feedbackKinds;
type Status = keyof typeof feedbackStatuses;
const prompts = {
  feature: '希望增加什么功能？它能在哪些场景帮到你？',
  bug: '请描述操作步骤、预期结果和实际发生的情况。',
  role: '请写下角色名、能力和推荐理由。',
};

export function FeedbackSquare({ admin, onHome }: { admin: boolean; onHome(): void }) {
  const [page, setPage] = useState<FeedbackPage>();
  const [mine, setMine] = useState(false);
  const [offset, setOffset] = useState(0);
  const [writing, setWriting] = useState(false);
  const [kind, setKind] = useState<Kind>('feature');
  const [content, setContent] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<{ id: string; action: 'block' | 'remove' }>();
  const unavailable = !page || page.blocked || page.pending >= page.limit;

  async function load(own: boolean, start: number, signal?: AbortSignal, resetScroll = true) {
    setConfirm(undefined);
    setBusy(true);
    setError('');
    try {
      const read = (at: number) => http<FeedbackPage>(`/feedback?mine=${Number(own)}&offset=${at}`, undefined, 'GET', true, false, signal);
      let result = await read(start);
      if (!result.items.length && start > 0) {
        start = 0;
        result = await read(0);
      }
      if (signal?.aborted) return;
      setPage(result);
      setMine(own);
      setOffset(start);
      if (resetScroll && !signal) window.scrollTo(0, 0);
    } catch {
      if (!signal?.aborted) setError('反馈加载失败，请刷新重试。');
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    void load(false, 0, controller.signal);
    return () => controller.abort();
  }, []);

  async function act(input: FeedbackAction) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await http('/feedback', input);
      if (input.action === 'add') {
        setWriting(false);
        setContent('');
      }
      await load(mine, input.action === 'add' ? 0 : offset, undefined, input.action === 'add');
    } catch (e) {
      if (e instanceof HttpFailure && [403, 404, 409].includes(e.status)) {
        await load(mine, offset);
        if (e.status === 409) setError('该账号的未处理反馈已达上限，请等其他反馈处理结束。');
        else if (e.status === 404) setError('反馈或用户已不存在。');
        else setError(input.action === 'add' ? '此账号已被禁止提交反馈。' : '无权执行此操作。');
      } else {
        setBusy(false);
        setError(e instanceof Error ? e.message : '操作失败，请重试。');
      }
      window.scrollTo(0, 0);
    }
  }

  return <main className="account-main account-section-page feedback-page">
    <AccountPageHeader title="反馈广场" description="提出新功能、报告 Bug，或为你希望加入的角色点赞。" onHome={onHome}
      actions={<button type="button" className="button button--secondary" disabled={busy} onClick={() => void load(mine, offset)}>
        <RefreshCw size={16} />刷新
      </button>} />
    <div className="feedback" aria-busy={busy}>
      {error && <p role="alert">{error}</p>}
      {!page && busy && <p>正在加载反馈…</p>}
      {page && <>
        <div className="feedback__row">
          <div className="feedback__tabs">
            {['全部', '我的'].map((label, i) => <button type="button" key={label} aria-pressed={mine === !!i}
              disabled={busy} onClick={() => void load(!!i, 0)}>{label}</button>)}
          </div>
          <button type="button" className="button button--primary" disabled={busy || (!writing && unavailable)}
            aria-expanded={writing} onClick={() => setWriting(!writing)}>{writing ? '收起' : <><Plus size={16} />写反馈</>}</button>
        </div>
        <small>{page.blocked ? '管理员已禁止此账号提交反馈。' :
          `我的未处理反馈 ${page.pending} / ${page.limit} · ${unavailable ? '已达上限，处理结束后可继续提交' : '含待处理和处理中'}`}</small>
        {writing && <form onSubmit={event => {
          event.preventDefault();
          if (!unavailable && content.trim()) void act({ action: 'add', kind, content });
        }}>
          <select aria-label="反馈类型" value={kind} disabled={busy} onChange={e => setKind(e.target.value as Kind)}>
            {Object.entries(feedbackKinds).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
          <textarea aria-label="反馈内容" autoFocus rows={5} maxLength={1000} required disabled={busy}
            placeholder={prompts[kind]} value={content} onChange={e => setContent(e.target.value)} />
          <div className="feedback__row"><small>昵称和内容将公开 · {content.length}/1000</small>
            <button type="submit" className="button button--primary" disabled={busy || unavailable || !content.trim()}>发布</button>
          </div>
        </form>}
        {admin && page.bans.length > 0 && <details><summary>禁止反馈的用户（{page.bans.length}）</summary>
          {page.bans.map(user => <div key={user.userId} className="feedback__row">
            <span>{user.displayName}</span>
            <button disabled={busy} onClick={() => void act({ action: 'block', id: user.userId, blocked: false })}>解除禁止</button>
          </div>)}
        </details>}
        {!page.items.length && <p className="feedback__empty">{mine ? '你还没有发布反馈。' : '还没有反馈，欢迎分享你的想法。'}</p>}
        {page.items.map(item => <article key={item.id}>
          <div className="feedback__row">
            <strong>{feedbackKinds[item.kind]}</strong>
            {admin ? <select aria-label="标记反馈状态" value={item.status} disabled={busy}
              onChange={e => void act({ action: 'mark', id: item.id, status: e.target.value as Status })}>
              {Object.entries(feedbackStatuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select> : <small data-status={item.status}>{feedbackStatuses[item.status]}</small>}
          </div>
          <p>{item.content}</p>
          <div className="feedback__row">
            <small>{item.displayName}{item.mine && '（我）'} · {new Date(item.createdAt).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' })}</small>
            <button type="button" aria-pressed={item.liked} disabled={busy} aria-label={`${item.liked ? '取消点赞' : '点赞'}，${item.likes} 赞`}
              onClick={() => void act({ action: 'like', id: item.id, liked: !item.liked })}><ThumbsUp size={15} />{item.likes}</button>
          </div>
          {admin && <div className="feedback__moderation">
            {confirm?.id === item.id ? <>
              <span>{confirm.action === 'remove' ? '删除这条反馈和所有点赞？此操作无法恢复。' : '禁止「' + item.displayName + '」继续提交反馈？'}</span>
              <button disabled={busy} onClick={() => setConfirm(undefined)}>取消</button>
              <button disabled={busy} onClick={() => {
                if (confirm.action === 'remove') void act({ action: 'remove', id: item.id });
                else if (item.userId) void act({ action: 'block', id: item.userId, blocked: true });
              }}>{confirm.action === 'remove' ? '确认删除' : '确认禁止'}</button>
            </> : <>
              {!item.mine && item.userId && !page.bans.some(user => user.userId === item.userId) &&
                <button disabled={busy} onClick={() => setConfirm({ id: item.id, action: 'block' })}>禁止该用户反馈</button>}
              <button disabled={busy} onClick={() => setConfirm({ id: item.id, action: 'remove' })}>删除</button>
            </>}
          </div>}
        </article>)}
        {(offset > 0 || page.more) && <div className="feedback__row">
          <button disabled={busy || !offset} onClick={() => void load(mine, Math.max(0, offset - page.pageSize))}>上一页</button>
          <button disabled={busy || !page.more} onClick={() => void load(mine, offset + page.items.length)}>下一页</button>
        </div>}
      </>}
    </div>
  </main>;
}
