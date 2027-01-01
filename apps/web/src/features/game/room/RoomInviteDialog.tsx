import { errorText, useCopy } from '../../../shared/i18n';
import { useEffect, useRef, useState } from 'react';
import { roomInviteResponseSchema, roomViewSchema, type RoomViewDto } from '@ticktale/protocol';
import { Check, ChevronDown, Copy, RotateCcw } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { http, HttpFailure } from '../../../shared/network';
import { roomInviteUrl } from '../../../shared/roomInviteLink';
import { Modal } from '../../../shared/ui/Modal';
import './room-invite.css';

type Kind = 'normal' | 'bypass';
type AccessChange = { allowGuests: boolean } | { linksEnabled: boolean } | { resetBypass: true };
const failureMessage = (cause: unknown) => cause instanceof HttpFailure ? cause : 'failed' as const;

// 切换类型或修改准入设置时卸载本组件，旧请求即使晚到也不能恢复原来的链接和二维码。
function InviteLink({ path, kind }: { path: string; kind: Kind }) {
  const copy = useCopy();
  const { common, invite } = copy;
  const field = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState('');
  const [error, setError] = useState<HttpFailure | 'failed'>();
  const [feedback, setFeedback] = useState<'copied' | 'manual'>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setError(undefined);
    http(path + '/share', { kind }).then(response => {
      if (!active) return;
      const { token } = roomInviteResponseSchema.parse(response);
      setUrl(roomInviteUrl(token));
    }).catch(cause => { if (active) setError(failureMessage(cause)); });
    return () => { active = false; };
  }, [path, kind, attempt]);

  useEffect(() => {
    if (feedback === 'manual') {
      field.current?.focus();
      field.current?.select();
    } else if (feedback === 'copied') {
      const timer = window.setTimeout(() => setFeedback(undefined), 2000);
      return () => window.clearTimeout(timer);
    }
  }, [feedback]);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setFeedback('copied');
    } catch {
      setFeedback('manual');
    }
  }

  if (error) return <p className="form-error" role="alert">{error === 'failed' ? common.requestFailed : errorText(error, copy)} <button type="button" className="text-button" onClick={() => setAttempt(n => n + 1)}>{common.retry}</button></p>;
  if (!url) return <p role="status">{invite.generating}</p>;
  return <>
    <QRCodeSVG role="img" aria-label={invite.qr} value={url} size={180} marginSize={4} />
    <button className="button button--primary button--wide" type="button" onClick={copyLink} aria-live="polite">
      {feedback === 'copied' ? <><Check size={16} />{common.copyDone}</> : <><Copy size={16} />{invite.copy}</>}
    </button>
    {feedback === 'manual' && <label className="field room-invite__link">
      <span role="status">{invite.manualCopy}</span>
      <input ref={field} aria-label={invite.link} readOnly value={url} autoComplete="off" onFocus={event => event.target.select()} />
    </label>}
  </>;
}

export function RoomInviteDialog({ roomId, showSettings = false, onClose }: {
  roomId: string; showSettings?: boolean; onClose(): void;
}) {
  const copy = useCopy();
  const { common, invite } = copy;
  const path = '/rooms/' + encodeURIComponent(roomId);
  const [room, setRoom] = useState<RoomViewDto>();
  const [kind, setKind] = useState<Kind>('normal');
  const [settingsOpen, setSettingsOpen] = useState(showSettings);
  const [confirm, setConfirm] = useState<'reset' | 'close'>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<HttpFailure | 'failed'>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setError(undefined);
    http(path).then(response => {
      if (!active) return;
      const current = roomViewSchema.parse(response);
      setRoom(current);
      if (current.linksEnabled === false) setSettingsOpen(true);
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
  return <Modal title={invite.shareTitle(roomId)} onClose={onClose}>
    <div className="room-invite">
      {error ? <p className="form-error" role="alert">{error === 'failed' ? common.requestFailed : errorText(error, copy)} <button type="button" className="text-button" onClick={() => setAttempt(n => n + 1)}>{common.reload}</button></p>
        : !room ? <p role="status">{invite.loadingSettings}</p>
        : room.status !== 'lobby' ? <p role="status">{invite.setupOnly}</p>
        : <>
          {enabled && <>
            {room.hasKey && <div className="room-invite__kinds" role="group" aria-label={invite.method}>
              {(['normal', 'bypass'] as const).map(value => <button key={value} type="button" aria-pressed={selected === value}
                disabled={saving} onClick={() => { setKind(value); setConfirm(undefined); }}>
                {value === 'normal' ? invite.withKey : invite.withoutKey}
              </button>)}
            </div>}
            {selected === 'bypass' && <p className="room-invite__warning">{invite.warning}</p>}
            {saving ? <p role="status">{invite.saving}</p> : <InviteLink key={selected} path={path} kind={selected} />}
          </>}
          <button type="button" className="room-invite__settings" aria-expanded={settingsOpen}
            onClick={() => { setSettingsOpen(!settingsOpen); setConfirm(undefined); }}>
            {invite.settings}
            <span>{!enabled ? invite.off : !allowGuests ? invite.accountsOnly : ''}</span>
            <ChevronDown size={16} />
          </button>
          {settingsOpen && <section className="room-invite__access" aria-label={invite.settings}>
            <label className="checkbox-row"><input type="checkbox" checked={allowGuests} disabled={saving}
              onChange={() => update({ allowGuests: !allowGuests })} />{invite.allowGuests}</label>
            <label className="checkbox-row"><input type="checkbox" checked={enabled} disabled={saving}
              onChange={() => enabled ? setConfirm('close') : update({ linksEnabled: true })} />{invite.enable}</label>
            {enabled && room.hasKey && !confirm && <button type="button" className="text-button" disabled={saving}
              onClick={() => setConfirm('reset')}><RotateCcw size={14} />{invite.reset}</button>}
            {confirm && <>
              <p role="alert">{confirm === 'reset' ? invite.resetWarning : invite.offWarning}</p>
              <div className="button-row">
                <button type="button" className="button button--secondary" onClick={() => setConfirm(undefined)}>{common.cancel}</button>
                <button type="button" className="button button--danger" onClick={() => update(confirm === 'reset' ? { resetBypass: true } : { linksEnabled: false })}>
                  {confirm === 'reset' ? invite.confirmReset : invite.confirmOff}
                </button>
              </div>
            </>}
          </section>}
        </>}
    </div>
  </Modal>;
}
