import { useEffect, useState } from 'react';
import { SITE_BANNER_LIMIT } from '@ticktale/protocol';
import { notify } from '../../shared/ui/useToast';
import { friendsChanged } from '../friends/remoteTransport';
import { readBanner, updateBanner } from './remoteTransport';

export function BannerPanel() {
  const [saved, setSaved] = useState<string>();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void readBanner().then(({ content }) => {
      if (active) { setSaved(content); setDraft(content); }
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, []);

  async function save() {
    setBusy(true);
    try {
      const { content } = await updateBanner(draft.trim());
      setSaved(content);
      setDraft(content);
      friendsChanged();
      notify(content ? '已发布站内提醒' : '已撤下站内提醒', 'success');
    } catch { notify('保存失败，请重试', 'error'); }
    finally { setBusy(false); }
  }

  return <>
    <div className="admin-section-heading">
      <h2>站内提醒</h2>
      <p>修改内容后，已关闭提醒的用户会再次看到。清空文字并保存即可撤下。</p>
    </div>
    {failed ? <p role="alert">读取提醒失败，请重新打开此模块。</p> : <form className="banner-editor" onSubmit={event => { event.preventDefault(); void save(); }}>
      <label htmlFor="banner-content">提醒内容（{draft.length}/{SITE_BANNER_LIMIT}）</label>
      <textarea id="banner-content" className="input" rows={4} maxLength={SITE_BANNER_LIMIT} value={draft}
        placeholder="示例：12 月 28 日 02:00–03:00（北京时间）停服维护，届时对局将中断，请提前结束对局。"
        disabled={saved === undefined || busy} onChange={event => setDraft(event.target.value)} />
      <button className="button button--primary" disabled={saved === undefined || saved === draft.trim() || busy}>
        {busy ? '保存中…' : saved && !draft.trim() ? '撤下提醒' : '发布提醒'}
      </button>
    </form>}
  </>;
}
