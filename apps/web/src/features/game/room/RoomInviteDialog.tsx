import { useEffect, useRef, useState } from 'react';
import { roomInviteResponseSchema, roomViewSchema, type RoomViewDto } from '@ticktale/protocol';
import { Copy, RotateCcw } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { http, HttpFailure } from '../../../shared/network';
import { Modal } from '../../../shared/ui/Modal';
import './room-invite.css';

type Kind = 'normal' | 'bypass';
type AccessChange = { allowGuests: boolean } | { linksEnabled: boolean } | { resetBypass: true };
const failureMessage = (cause: unknown) => cause instanceof HttpFailure ? cause.message : '请求失败，请重试。';

// 切换类型或修改准入设置时卸载本组件，旧请求即使晚到也不能恢复原来的链接和二维码。
function InviteLink({ path, kind }: { path: string; kind: Kind }) {
  const field = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    http(path + '/share', { kind }).then(response => {
      if (!active) return;
      const { token } = roomInviteResponseSchema.parse(response);
      setUrl(location.origin + location.pathname + '#invite/' + token);
    }).catch(cause => { if (active) setError(failureMessage(cause)); });
    return () => { active = false; };
  }, [path, kind, attempt]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setFeedback('链接已复制');
    } catch {
      field.current?.focus();
      field.current?.select();
      setFeedback('复制失败，请手动复制链接。');
    }
  }

  if (error) return <p className="form-error" role="alert">{error} <button type="button" className="text-button" onClick={() => setAttempt(n => n + 1)}>重试</button></p>;
  if (!url) return <p role="status">正在生成邀请链接…</p>;
  return <>
    <QRCodeSVG role="img" aria-label="邀请二维码" value={url} size={168} marginSize={4} />
    <div className="room-invite__link">
      <label className="field">
        <input ref={field} aria-label="邀请链接" readOnly value={url} autoComplete="off" onFocus={event => event.target.select()} />
      </label>
      <button className="button button--primary" type="button" onClick={copy}><Copy size={15} />复制链接</button>
    </div>
    {feedback && <p role="status">{feedback}</p>}
  </>;
}

export function RoomInviteDialog({ roomId, onClose }: { roomId: string; onClose(): void }) {
  const path = '/rooms/' + encodeURIComponent(roomId);
  const [room, setRoom] = useState<RoomViewDto>();
  const [kind, setKind] = useState<Kind>('normal');
  const [confirm, setConfirm] = useState<'reset' | 'close'>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    http(path).then(response => {
      if (active) setRoom(roomViewSchema.parse(response));
    }).catch(cause => { if (active) setError(failureMessage(cause)); });
    return () => { active = false; };
  }, [path, attempt]);

  async function update(change: AccessChange) {
    setConfirm(undefined);
    setSaving(true);
    try {
      const next = roomViewSchema.parse(await http(path + '/access', change));
      setRoom(next);
      if (!next.hasKey || next.linksEnabled === false) setKind('normal');
    } catch (cause) {
      // 响应丢失时服务端可能已经撤销邀请，重试先读取当前状态。
      setRoom(undefined);
      setError(failureMessage(cause));
    } finally { setSaving(false); }
  }

  const enabled = room?.linksEnabled !== false;
  const allowGuests = room?.allowGuests !== false;
  const selected = room?.hasKey ? kind : 'normal';
  return <Modal title={'邀请加入房间 #' + roomId} onClose={onClose}>
    <div className="room-invite">
      {error ? <p className="form-error" role="alert">{error} <button type="button" className="text-button" onClick={() => setAttempt(n => n + 1)}>重新加载</button></p>
        : !room ? <p role="status">正在读取房间设置…</p>
        : room.status !== 'lobby' ? <p role="status">仅准备阶段可以邀请新成员。</p>
        : <>
          {enabled && <>
            {room.hasKey ? <div className="room-invite__kinds" role="group" aria-label="分享方式">
              {(['normal', 'bypass'] as const).map(value => <button key={value} type="button" aria-pressed={selected === value}
                className={'button button--' + (selected === value ? 'primary' : 'secondary')} disabled={saving}
                onClick={() => { setKind(value); setConfirm(undefined); }}>{value === 'normal' ? '普通链接' : '免密邀请链接'}</button>)}
            </div> : <strong>普通链接</strong>}
            <p className={selected === 'bypass' ? 'room-invite__warning' : 'muted'}>
              {selected === 'bypass' ? '收到或被转发此链接的人都能免密加入。'
                : room.hasKey ? '打开链接或扫码后，仍需填写房间密钥。' : '未设置密钥，知道房号的人都可以加入。'}
            </p>
            {saving ? <p role="status">正在更新设置…</p> : <InviteLink key={selected} path={path} kind={selected} />}
          </>}
          <section className="room-invite__access" aria-label="房间准入设置">
            <label className="checkbox-row"><input type="checkbox" checked={allowGuests} disabled={saving}
              onChange={() => update({ allowGuests: !allowGuests })} />允许新游客加入</label>
            <label className="checkbox-row"><input type="checkbox" checked={enabled} disabled={saving}
              onChange={() => enabled ? setConfirm('close') : update({ linksEnabled: true })} />开启链接邀请</label>
            <p className="muted">关闭链接邀请会让已发链接和二维码失效。限制凭房号加入请设置密钥。现有成员不受影响。</p>
            {enabled && room.hasKey && !confirm && <button type="button" className="text-button" disabled={saving}
              onClick={() => setConfirm('reset')}><RotateCcw size={14} />重置免密链接</button>}
            {confirm && <>
              <p role="alert">{confirm === 'reset' ? '已发免密链接将立即失效，普通链接仍有效。' : '重新开启后，旧链接也无法恢复。'}</p>
              <div className="button-row">
                <button type="button" className="button button--secondary" onClick={() => setConfirm(undefined)}>取消</button>
                <button type="button" className="button button--danger" onClick={() => update(confirm === 'reset' ? { resetBypass: true } : { linksEnabled: false })}>
                  {confirm === 'reset' ? '确认重置' : '确认关闭'}
                </button>
              </div>
            </>}
          </section>
        </>}
    </div>
  </Modal>;
}
