import { useEffect, useRef, useState } from 'react';
import { Ban, Bug, Lightbulb, Plus, RefreshCw, RotateCcw, ThumbsUp, Trash2, UserPlus } from 'lucide-react';
import { feedbackKinds, feedbackStatuses, feedbackSorts, type FeedbackQuery, type FeedbackAction, type FeedbackPage } from '@ticktale/protocol';
import { http, HttpFailure } from '../../shared/http';
import { AccountPageHeader } from '../../shared/ui/AccountPageHeader';
import './feedback.css';

type Kind = keyof typeof feedbackKinds;
type Status = keyof typeof feedbackStatuses;
const icons = { feature: Lightbulb, bug: Bug, role: UserPlus };
const prompts = {
  feature: '希望增加什么功能？它能在哪些场景帮到你？',
  bug: '请描述操作步骤、预期结果和实际发生的情况。',
  role: '请写下角色名、能力和推荐理由。',
};

export function FeedbackSquare({ admin, onHome }: { admin: boolean; onHome(): void }) {
  const [page, setPage] = useState<FeedbackPage>();
  const [query, setQuery] = useState<FeedbackQuery>({});
  const filtered = !!(query.kind || query.status);
  const [mine, setMine] = useState(false);
  const [cursors, setCursors] = useState<string[]>([]);
  const [published, setPublished] = useState(false);
  const votes = useRef(new Map<string, Promise<unknown>>());
  const [voting, setVoting] = useState<string[]>([]);
  const [voteErrors, setVoteErrors] = useState<Record<string, string>>({});
  const [writing, setWriting] = useState(false);
  const [kind, setKind] = useState<Kind>('feature');
  const [content, setContent] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<{ id: string; action: 'block' | 'remove' }>();
  const unavailable = !page || page.blocked || page.pending >= page.limit;

  async function load(own: boolean, history: string[], { signal, resetScroll = true, options = query }: {
    signal?: AbortSignal; resetScroll?: boolean; options?: FeedbackQuery;
  } = {}) {
    setConfirm(undefined);
    setBusy(true);
    setError('');
    try {
      // 列表读取不能覆盖尚未完成的点赞。
      await Promise.allSettled(votes.current.values());
      const params = new URLSearchParams({ mine: String(Number(own)) });
      if (options.kind) params.set('kind', options.kind);
      if (options.status) params.set('status', options.status);
      if (options.sort && options.sort !== 'newest') params.set('sort', options.sort);
      const read = (cursor?: string) => http<FeedbackPage>(
        '/feedback?' + params + (cursor ? '&before=' + encodeURIComponent(cursor) : ''),
        undefined, 'GET', true, false, signal);
      let result = await read(history.at(-1));
      if (!result.items.length && history.length) {
        history = [];
        result = await read();
      }
      if (signal?.aborted) return;
      setVoteErrors({});
      setPage(result);
      setQuery(options);
      setMine(own);
      setCursors(history);
      if (resetScroll && !signal) window.scrollTo(0, 0);
    } catch {
      if (!signal?.aborted) setError('反馈加载失败，请刷新重试。');
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    void load(false, [], { signal: controller.signal });
    return () => controller.abort();
  }, []);

  function changeQuery(options: FeedbackQuery) {
    setPublished(false);
    void load(mine, [], { resetScroll: false, options });
  }

  async function vote(id: string, liked: boolean) {
    if (busy || votes.current.has(id)) return;
    setVoteErrors(prev => ({ ...prev, [id]: '' }));
    setVoting(prev => [...prev, id]);
    const request = http<{ liked: boolean; likes: number }>('/feedback', { action: 'like', id, liked });
    votes.current.set(id, request);
    try {
      const result = await request;
      setPage(prev => prev && ({ ...prev, items: prev.items.map(item => item.id === id
        ? { ...item, liked: result.liked, likes: result.likes } : item) }));
    } catch (e) {
      const message = e instanceof HttpFailure && e.status === 404 ? '反馈已不存在，请刷新。' : '点赞操作失败，请重试。';
      setVoteErrors(prev => ({ ...prev, [id]: message }));
    } finally {
      votes.current.delete(id);
      setVoting(prev => prev.filter(key => key !== id));
    }
  }

  async function act(input: Exclude<FeedbackAction, { action: 'like' }>) {
    if (busy) return;
    setBusy(true);
    setError('');
    setPublished(false);
    try {
      await http('/feedback', input);
      if (input.action === 'add') {
        setPublished(true);
        setQuery({});
        setCursors([]);
        setPage(undefined);
        window.scrollTo(0, 0);
        setWriting(false);
        setContent('');
      }
      await load(mine, input.action === 'add' ? [] : cursors, { resetScroll: false, options: input.action === 'add' ? {} : query });
    } catch (e) {
      if (e instanceof HttpFailure && [403, 404, 409].includes(e.status)) {
        await load(mine, cursors);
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
      actions={<button type="button" className="button button--secondary" disabled={busy} onClick={() => void load(mine, cursors)}>
        <RefreshCw size={16} />刷新
      </button>} />
    <div className="feedback" aria-busy={busy}>
      {published && <p role="status">反馈已发布。</p>}
      {error && <p role="alert">{error}</p>}
      {!page && busy && <p>正在加载反馈…</p>}
      {page && <>
        <div className="feedback__toolbar">
          <div className="feedback__tabs">
            {['全部', '我的'].map((label, i) => <button type="button" key={label} aria-pressed={mine === !!i}
              disabled={busy} onClick={() => void load(!!i, [])}>{label}</button>)}
          </div>
          <div className="feedback__filters">
            <select aria-label="筛选反馈类型" value={query.kind ?? ''} disabled={busy}
              onChange={e => changeQuery({ ...query, kind: (e.target.value || undefined) as FeedbackQuery['kind'] })}>
              <option value="">全部类型</option>
              {Object.entries(feedbackKinds).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
            <select aria-label="筛选处理状态" value={query.status ?? ''} disabled={busy}
              onChange={e => changeQuery({ ...query, status: (e.target.value || undefined) as FeedbackQuery['status'] })}>
              <option value="">全部状态</option>
              {Object.entries(feedbackStatuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
            <select aria-label="反馈排序" value={query.sort ?? 'newest'} disabled={busy}
              onChange={e => changeQuery({ ...query, sort: e.target.value as FeedbackQuery['sort'] })}>
              {Object.entries(feedbackSorts).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
            {(filtered || (query.sort && query.sort !== 'newest')) &&
              <button disabled={busy} onClick={() => changeQuery({})}><RotateCcw size={14} />重置</button>}
          </div>
          <button type="button" className="button button--primary" disabled={busy || (!writing && unavailable)}
            aria-expanded={writing} onClick={() => { setPublished(false); setWriting(!writing); }}>{writing ? '收起' : <><Plus size={16} />写反馈</>}</button>
          <small>{page.blocked ? '管理员已禁止此账号提交反馈。' :
          `我的未处理反馈 ${page.pending} / ${page.limit}`}</small>
        </div>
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
        {!page.items.length && <p className="feedback__empty">{filtered ? '没有符合条件的反馈，请调整筛选条件。' : mine ? '你还没有发布反馈。' : '还没有反馈，欢迎分享你的想法。'}</p>}
        <div className="feedback__grid">
          {page.items.map(item => {
            const Icon = icons[item.kind];
            return <article key={item.id}>
              <div className="feedback__row">
                <strong data-kind={item.kind}><Icon size={16} />{feedbackKinds[item.kind]}</strong>
                {admin ? <select aria-label="标记反馈状态" value={item.status} disabled={busy}
                  onChange={e => void act({ action: 'mark', id: item.id, status: e.target.value as Status })}>
                  {Object.entries(feedbackStatuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select> : <small data-status={item.status}>{feedbackStatuses[item.status]}</small>}
              </div>
              <p>{item.content}</p>
              <div className="feedback__row">
                <small>{item.displayName}{item.mine && '（我）'} · {new Date(item.createdAt).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' })}</small>
                <div className="feedback__actions">
                  <button type="button" aria-pressed={item.liked} disabled={busy || voting.includes(item.id)} aria-label={`${item.liked ? '取消点赞' : '点赞'}，${item.likes} 赞`}
                    onClick={() => void vote(item.id, !item.liked)}><ThumbsUp size={15} />{item.likes}</button>
                  {admin && confirm?.id !== item.id && <>
                    {!item.mine && item.userId && !page.bans.some(user => user.userId === item.userId) &&
                      <button disabled={busy} aria-label="禁止该用户反馈" title="禁止该用户反馈"
                        onClick={() => setConfirm({ id: item.id, action: 'block' })}><Ban size={15} /></button>}
                    <button disabled={busy} aria-label="删除" title="删除"
                      onClick={() => setConfirm({ id: item.id, action: 'remove' })}><Trash2 size={15} /></button>
                  </>}
                </div>
              </div>
              {voteErrors[item.id] && <small role="alert">{voteErrors[item.id]}</small>}
              {admin && confirm?.id === item.id && <div className="feedback__moderation">
                <span>{confirm.action === 'remove' ? '删除这条反馈和所有点赞？此操作无法恢复。' : '禁止「' + item.displayName + '」继续提交反馈？'}</span>
                <button disabled={busy} onClick={() => setConfirm(undefined)}>取消</button>
                <button disabled={busy} onClick={() => {
                  if (confirm.action === 'remove') void act({ action: 'remove', id: item.id });
                  else if (item.userId) void act({ action: 'block', id: item.userId, blocked: true });
                }}>{confirm.action === 'remove' ? '确认删除' : '确认禁止'}</button>
              </div>}
            </article>;
          })}
        </div>
        {(cursors.length > 0 || page.next) && <div className="feedback__row">
          <button disabled={busy || !cursors.length} onClick={() => void load(mine, cursors.slice(0, -1))}>上一页</button>
          <small>第 {cursors.length + 1} 页</small>
          <button disabled={busy || !page.next} onClick={() => page.next && void load(mine, [...cursors, page.next])}>下一页</button>
        </div>}
      </>}
    </div>
  </main>;
}
