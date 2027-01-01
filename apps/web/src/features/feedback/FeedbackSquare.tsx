import { useCopy } from '../../shared/i18n';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Ban, Bug, Lightbulb, Pencil, Plus, RefreshCw, RotateCcw, ThumbsUp, Trash2, UserPlus } from 'lucide-react';
import { feedbackKinds, feedbackStatuses, feedbackSorts, type FeedbackQuery, type FeedbackAction, type FeedbackPage } from '@ticktale/protocol';
import { http, HttpFailure } from '../../shared/http';
import { AccountPageHeader } from '../../shared/ui/AccountPageHeader';
import { Modal } from '../../shared/ui/Modal';
import { roleFeedbackHash } from './feedbackLinks';
import './feedback.css';

type Kind = keyof typeof feedbackKinds;
type Item = FeedbackPage['items'][number];
type Draft = Pick<Item, 'kind' | 'content'>;
type Status = keyof typeof feedbackStatuses;
type Confirmation = { id: string; action: 'block' | 'remove' };
type Action = Exclude<FeedbackAction, { action: 'like' }>;
const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' });
const icons = { feature: Lightbulb, bug: Bug, role: UserPlus };
const prompts = {
  feature: '希望增加什么功能？它能在哪些场景帮到你？',
  bug: '请描述操作步骤、预期结果和实际发生的情况。',
  role: '请写下角色名、能力和推荐理由。',
};

export function FeedbackSquare({ admin, onHome }: { admin: boolean; onHome(): void }) {
  const { t, label: translate } = useCopy();
  const [page, setPage] = useState<FeedbackPage>();
  const [query, setQuery] = useState<FeedbackQuery>({});
  const filtered = !!(query.kind || query.status);
  const [mine, setMine] = useState(false);
  const [cursors, setCursors] = useState<string[]>([]);
  const [published, setPublished] = useState(false);
  const votes = useRef(new Map<string, Promise<unknown>>());
  const [voting, setVoting] = useState<string[]>([]);
  const [voteErrors, setVoteErrors] = useState<Record<string, string>>({});
  const newDraft = useRef<Draft>({ kind: 'feature', content: '' });
  const [editor, setEditor] = useState<(Draft & { item?: Item })>();
  const openEditor = useCallback((item?: Item) => {
    setPublished(false);
    setError('');
    setConfirm(undefined);
    setEditor(item ? { item, kind: item.kind, content: item.content } : newDraft.current);
  }, []);
  function closeEditor() {
    if (editor && !editor.item) newDraft.current = editor;
    setEditor(undefined);
    setError('');
  }
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<Confirmation>();
  const blockedUsers = useMemo(() => new Set(page?.bans?.map(user => user.userId)), [page?.bans]);
  const unavailable = !page || page.blocked || page.pending >= page.limit;

  const load = useCallback(async (own: boolean, history: string[], { signal, resetScroll = true, options }: {
    signal?: AbortSignal; resetScroll?: boolean; options: FeedbackQuery;
  }) => {
    setConfirm(undefined);
    setBusy(true);
    setError('');
    try {
      // 列表读取不能覆盖尚未完成的点赞。
      await Promise.allSettled(votes.current.values());
      if (signal?.aborted) return;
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
      if (signal && location.hash === roleFeedbackHash && !result.blocked && result.pending < result.limit) {
        setEditor({ kind: 'role', content: '' });
      }
      setQuery(options);
      setMine(own);
      setCursors(history);
      if (resetScroll && !signal) window.scrollTo(0, 0);
    } catch {
      if (!signal?.aborted) setError('反馈加载失败，请刷新重试。');
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void load(false, [], { signal: controller.signal, options: {} });
    return () => controller.abort();
  }, [load]);

  function changeQuery(options: FeedbackQuery) {
    setPublished(false);
    void load(mine, [], { resetScroll: false, options });
  }

  const vote = useCallback(async (id: string, liked: boolean) => {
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
  }, [busy]);

  const act = useCallback(async (input: Action) => {
    if (busy) return;
    setBusy(true);
    setError('');
    setPublished(false);
    try {
      await http('/feedback', input);
      if (input.action === 'add' || input.action === 'edit') setEditor(undefined);
      if (input.action === 'add') {
        setPublished(true);
        setQuery({});
        setCursors([]);
        setPage(undefined);
        window.scrollTo(0, 0);
        newDraft.current = { kind: input.kind, content: '' };
      }
      await load(mine, input.action === 'add' ? [] : cursors, { resetScroll: false, options: input.action === 'add' ? {} : query });
    } catch (e) {
      if (e instanceof HttpFailure && [403, 404, 409].includes(e.status)) {
        await load(mine, cursors, { options: query });
        if (e.status === 409) setError('该账号的未处理反馈已达上限，请等其他反馈处理结束。');
        else if (e.status === 404) setError('反馈或用户已不存在。');
        else setError(input.action === 'add' ? '此账号已被禁止提交反馈。' : '无权执行此操作。');
      } else {
        setBusy(false);
        setError(e instanceof Error ? e.message : '操作失败，请重试。');
      }
      window.scrollTo(0, 0);
    }
  }, [busy, cursors, load, mine, query]);

  return <main className="account-main account-section-page feedback-page">
    <AccountPageHeader title={t('反馈广场')} description={t('提出新功能、报告 Bug，或为你希望加入的角色点赞。')} onHome={onHome}
      actions={<button type="button" className="button button--secondary" disabled={busy} onClick={() => void load(mine, cursors, { options: query })}>
        <RefreshCw size={16} />{t('刷新')}
      </button>} />
    <div className="feedback" aria-busy={busy}>
      {published && <p role="status">{t('反馈已发布。')}</p>}
      {error && !editor && <p role="alert">{error}</p>}
      {!page && busy && <p>{t('正在加载反馈…')}</p>}
      {page && <>
        <div className="feedback__toolbar">
          <div className="feedback__tabs">
            {[t('全部'), t('我的')].map((label, i) => <button type="button" key={label} aria-pressed={mine === !!i}
              disabled={busy} onClick={() => void load(!!i, [], { options: query })}>{label}</button>)}
          </div>
          <div className="feedback__filters">
            <select aria-label={t('筛选反馈类型')} value={query.kind ?? ''} disabled={busy}
              onChange={e => changeQuery({ ...query, kind: (e.target.value || undefined) as FeedbackQuery['kind'] })}>
              <option value="">{t('全部类型')}</option>
              {Object.entries(feedbackKinds).map(([key, label]) => <option key={key} value={key}>{translate(label)}</option>)}
            </select>
            <select aria-label={t('筛选处理状态')} value={query.status ?? ''} disabled={busy}
              onChange={e => changeQuery({ ...query, status: (e.target.value || undefined) as FeedbackQuery['status'] })}>
              <option value="">{t('全部状态')}</option>
              {Object.entries(feedbackStatuses).map(([key, label]) => <option key={key} value={key}>{translate(label)}</option>)}
            </select>
            <select aria-label={t('反馈排序')} value={query.sort ?? 'newest'} disabled={busy}
              onChange={e => changeQuery({ ...query, sort: e.target.value as FeedbackQuery['sort'] })}>
              {Object.entries(feedbackSorts).map(([key, label]) => <option key={key} value={key}>{translate(label)}</option>)}
            </select>
            {(filtered || (query.sort && query.sort !== 'newest')) &&
              <button disabled={busy} onClick={() => changeQuery({})}><RotateCcw size={14} />{t('重置')}</button>}
          </div>
          <button type="button" className="button button--primary" disabled={busy || unavailable}
            aria-haspopup="dialog" onClick={() => openEditor()}><Plus size={16} />{t('写反馈')}</button>
          <small>{page.blocked ? '管理员已禁止此账号提交反馈。' :
          `${t('我的未处理反馈')} ${page.pending} / ${page.limit}`}</small>
        </div>
        {editor && <FeedbackEditor draft={editor} onChange={setEditor} onClose={closeEditor}
          busy={busy} error={error} disabled={editor.item ? !admin && page.blocked : unavailable}
          onSubmit={act} />}
        {admin && page.bans.length > 0 && <details><summary>禁止反馈的用户（{page.bans.length}）</summary>
          {page.bans.map(user => <div key={user.userId} className="feedback__row">
            <span>{user.displayName}</span>
            <button disabled={busy} onClick={() => void act({ action: 'block', id: user.userId, blocked: false })}>解除禁止</button>
          </div>)}
        </details>}
        {!page.items.length && <p className="feedback__empty">{filtered ? t('没有符合条件的反馈，请调整筛选条件。') : mine ? t('你还没有发布反馈。') : t('还没有反馈，欢迎分享你的想法。')}</p>}
        <div className="feedback__grid">
          {page.items.map(item => <FeedbackCard key={item.id} item={item} admin={admin} busy={busy}
            blocked={admin ? !!item.userId && blockedUsers.has(item.userId) : page.blocked}
            voting={voting.includes(item.id)} voteError={voteErrors[item.id]}
            confirm={confirm?.id === item.id ? confirm.action : undefined}
            setConfirm={setConfirm} vote={vote} act={act} edit={openEditor} />)}
        </div>
        {(cursors.length > 0 || page.next) && <div className="feedback__row">
          <button disabled={busy || !cursors.length} onClick={() => void load(mine, cursors.slice(0, -1), { options: query })}>{t('上一页')}</button>
          <small>第 {cursors.length + 1} 页</small>
          <button disabled={busy || !page.next} onClick={() => page.next && void load(mine, [...cursors, page.next], { options: query })}>{t('下一页')}</button>
        </div>}
      </>}
    </div>
  </main>;
}

function FeedbackEditor({ draft, onChange, onClose, busy, error, disabled, onSubmit }: {
  draft: Draft & { item?: Item };
  onChange(value: Draft & { item?: Item }): void;
  onClose(): void;
  busy: boolean;
  error: string;
  disabled: boolean;
  onSubmit(input: Action): void;
}) {
  const { t, label: translate } = useCopy();
  const { item, kind, content } = draft;
  const canSubmit = !busy && !disabled && !!content.trim();
  return <Modal title={item ? '编辑反馈' : t('写反馈')} onClose={onClose} dismissible={!busy} footer={<>
    <button type="button" className="button button--secondary" disabled={busy} onClick={onClose}>{t('取消')}</button>
    <button type="submit" form="feedback-editor" className="button button--primary" disabled={!canSubmit}>
      {item ? t('保存') : t('发布')}
    </button>
  </>}>
    <form id="feedback-editor" onSubmit={event => {
      event.preventDefault();
      if (canSubmit) onSubmit(item ? { action: 'edit', id: item.id, kind, content } : { action: 'add', kind, content });
    }}>
      <div className="feedback__row">
        <select aria-label={t('反馈类型')} value={kind} disabled={busy}
          onChange={e => onChange({ ...draft, kind: e.target.value as Kind })}>
          {Object.entries(feedbackKinds).map(([key, label]) => <option key={key} value={key}>{translate(label)}</option>)}
        </select>
        {item && <small>发布者：{item.displayName}</small>}
      </div>
      <textarea aria-label={t('反馈内容')} autoFocus rows={7} maxLength={1000} required disabled={busy}
        placeholder={prompts[kind]} value={content} onChange={e => onChange({ ...draft, content: e.target.value })} />
      <div className="feedback__row">
        <small>{item ? '修改后保留原有点赞和处理状态' : '昵称和内容将公开'}</small>
        <small>{content.length}/1000</small>
      </div>
      {error && <p role="alert">{error}</p>}
    </form>
  </Modal>;
}

const FeedbackCard = memo(function FeedbackCard({
  item, admin, busy, blocked, voting, voteError, confirm, setConfirm, vote, act, edit,
}: {
  item: FeedbackPage['items'][number];
  admin: boolean;
  busy: boolean;
  blocked: boolean;
  voting: boolean;
  voteError: string | undefined;
  confirm: Confirmation['action'] | undefined;
  setConfirm(value: Confirmation | undefined): void;
  vote(id: string, liked: boolean): void;
  act(input: Action): void;
  edit(item: Item): void;
}) {
  const { t, label: translate, english } = useCopy();
  const Icon = icons[item.kind];
  const canEdit = admin || (item.mine && !blocked);
  return <article>
    <div className="feedback__row">
      <strong data-kind={item.kind}><Icon size={16} />{translate(feedbackKinds[item.kind])}</strong>
      {admin ? <select aria-label="标记反馈状态" value={item.status} disabled={busy}
        onChange={e => void act({ action: 'mark', id: item.id, status: e.target.value as Status })}>
        {Object.entries(feedbackStatuses).map(([key, label]) => <option key={key} value={key}>{translate(label)}</option>)}
      </select> : <small data-status={item.status}>{translate(feedbackStatuses[item.status])}</small>}
    </div>
    <p>{item.content}</p>
    {confirm && (admin || item.mine) ? <div className="feedback__row feedback__footer">
      <small>{confirm === 'remove' ? '删除这条反馈和所有点赞？此操作无法恢复。' : '禁止「' + item.displayName + '」继续提交反馈？'}</small>
      <div className="feedback__actions">
        <button disabled={busy} onClick={() => setConfirm(undefined)}>取消</button>
        <button className="feedback__danger" disabled={busy} onClick={() => {
          if (confirm === 'remove') void act({ action: 'remove', id: item.id });
          else if (item.userId) void act({ action: 'block', id: item.userId, blocked: true });
        }}>确认</button>
      </div>
    </div> : <div className="feedback__row feedback__footer">
      <small>{item.displayName}{item.mine && t('（我）')}{english ? ' · ' : ' 于 '}{dateFormat.format(item.createdAt)}</small>
      <div className="feedback__actions">
        <button type="button" aria-pressed={item.liked} disabled={busy || voting} aria-label={`${item.liked ? '取消点赞' : '点赞'}，${item.likes} 赞`}
          onClick={() => void vote(item.id, !item.liked)}><ThumbsUp size={15} />{item.likes}</button>
        {(admin || item.mine) && <>
          {canEdit && <button disabled={busy} aria-label="编辑" title="编辑"
            aria-haspopup="dialog" onClick={() => edit(item)}><Pencil size={15} /></button>}
          {admin && !item.mine && item.userId && !blocked &&
            <button className="feedback__danger" disabled={busy} aria-label="禁止该用户反馈" title="禁止该用户反馈"
              onClick={() => setConfirm({ id: item.id, action: 'block' })}><Ban size={15} /></button>}
          <button className="feedback__danger" disabled={busy} aria-label="删除" title="删除"
            onClick={() => setConfirm({ id: item.id, action: 'remove' })}><Trash2 size={15} /></button>
        </>}
      </div>
    </div>}
    {voteError && <small role="alert">{voteError}</small>}
  </article>;
});
