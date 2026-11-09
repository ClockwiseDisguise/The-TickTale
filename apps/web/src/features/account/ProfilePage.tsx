import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Camera, Check, EyeOff, FileClock, ImagePlus, LoaderCircle, Pencil, Shield, Trophy, UserRound } from 'lucide-react';
import { MotionTabs, usePanelMotion } from '../../shared/motion';
import { Avatar, EmptyState, Field, Modal } from '../../shared/ui';
import type { RecordsVisibility, RoomEntry, UserProfile } from '../../shared/types';
import type { Notify } from './AuthForms';
import { AVATAR_SIZE, encodeAvatar } from './avatarImage';
import { maskEmail, validateAvatar, validateDisplayName } from './validation';

const formatDate = (time: number) => new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(time);

export interface ProfileTransport {
  updateProfile(profile: UserProfile, patch: { displayName?: string; avatar?: string; recordsVisibility?: RecordsVisibility }): Promise<UserProfile>;
}

type ProfileTab = 'info' | 'history' | 'stats';

export function ProfilePage({ profile, transport, onUpdate, onHome, activeRoom, onResume, notify }: {
  profile: UserProfile; transport: ProfileTransport; onUpdate: (profile: UserProfile) => void;
  onHome: () => void; activeRoom: RoomEntry | null; onResume: () => void; notify: Notify;
}) {
  const [tab, setTab] = useState<ProfileTab>('info');
  const [editing, setEditing] = useState(false);
  const [nickname, setNickname] = useState(profile.displayName);
  const [nameError, setNameError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const profilePanel = useRef<HTMLElement>(null);
  usePanelMotion(profilePanel, tab);
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => { setNickname(profile.displayName); }, [profile.displayName]);
  async function saveName() {
    const error = validateDisplayName(nickname); setNameError(error); if (error || busy) return;
    setBusy(true);
    try { onUpdate(await transport.updateProfile(profile, { displayName: nickname })); setEditing(false); notify('昵称修改成功', 'success'); }
    catch (failure) { notify(failure instanceof Error ? failure.message : '昵称修改失败，请稍后重试', 'error'); }
    finally { setBusy(false); }
  }
  return <main className="account-main profile-page"><button type="button" className="back-link" onClick={onHome}><ArrowLeft size={16} />返回大厅</button>
    <div className="profile-heading"><div><h1>个人主页</h1><p className="muted">你的名字，你的故事，你走过的每一个夜晚。</p></div>{activeRoom && <button className="button button--secondary" type="button" onClick={onResume}>返回未结束的房间<ArrowRight size={16} /></button>}</div>
    <MotionTabs activeKey={tab} className="profile-tabs" label="个人主页模块">{([{ id: 'info', text: '个人信息', Icon: UserRound }, { id: 'history', text: '对局回顾', Icon: FileClock }, { id: 'stats', text: '胜率统计', Icon: Trophy }] as const).map(({ id, text, Icon }) => <button key={id} id={`profile-tab-${id}`} type="button" role="tab" aria-selected={tab === id} aria-controls={`profile-panel-${id}`} tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)}><Icon size={18} />{text}</button>)}</MotionTabs>
    <section ref={profilePanel} role="tabpanel" id={`profile-panel-${tab}`} aria-labelledby={`profile-tab-${tab}`} className="profile-body">
      {tab === 'info' ? <div className="profile-info-layout"><aside className="profile-avatar-card panel"><Avatar profile={profile} size={110} /><h2>{profile.displayName}</h2><span className="muted">@{profile.username}</span><button type="button" className="button button--secondary" onClick={() => fileInput.current?.click()}><Camera size={17} />更换头像</button><p>JPG / PNG / GIF / WebP<br />最大 8MB，保存时自动压缩</p><input ref={fileInput} type="file" className="sr-only" accept="image/jpeg,image/png,image/gif,image/webp" aria-label="选择头像图片" onChange={event => { const file = event.target.files?.[0]; if (file) { const error = validateAvatar(file); if (error) notify(error, 'error'); else setCropFile(file); } event.target.value = ''; }} /></aside><div className="profile-details panel"><div className="section-heading"><div><h2>个人信息</h2><p>让每一位同伴记住你的名字。</p></div><Shield size={22} className="gold" /></div><dl className="profile-data"><div><dt>邮箱</dt><dd>{profile.email ? maskEmail(profile.email) : <span className="muted">未绑定</span>}<small>如需更改请联系管理员</small></dd></div><div><dt>用户名</dt><dd>{profile.username}<small>用户名注册后不可更改</small></dd></div><div><dt>昵称</dt><dd>{editing ? <div className="nickname-editor"><Field label="新昵称" error={nameError}><input value={nickname} autoFocus maxLength={48} onChange={event => { setNickname(event.target.value); setNameError(undefined); }} onBlur={() => setNameError(validateDisplayName(nickname))} /></Field><div className="button-row"><button type="button" className="button button--primary button--small" disabled={busy || !!validateDisplayName(nickname)} onClick={() => void saveName()}>{busy ? <LoaderCircle className="spin" size={15} /> : <Check size={15} />}保存</button><button type="button" className="button button--ghost button--small" onClick={() => { setEditing(false); setNickname(profile.displayName); setNameError(undefined); }}>取消</button></div></div> : <span className="nickname-view">{profile.displayName}<button type="button" className="icon-button" aria-label="编辑昵称" onClick={() => { setNickname(profile.displayName); setEditing(true); }}><Pencil size={16} /></button></span>}</dd></div><div><dt>注册时间</dt><dd>{formatDate(profile.createdAt)}</dd></div></dl><ProfilePrivacy profile={profile} transport={transport} onUpdate={onUpdate} notify={notify} /><div className="profile-security"><span><Shield size={16} />账号安全</span><button className="text-button" type="button" onClick={() => notify('修改密码功能开发中')}>修改密码<ArrowRight size={14} /></button></div></div></div> : <>
        {tab === 'history' ? <RemoteHistory onHome={onHome} /> : <RemoteStats />}
      </>}
    </section>
    {cropFile && <AvatarCrop file={cropFile} onClose={() => setCropFile(null)} onSave={async avatar => { onUpdate(await transport.updateProfile(profile, { avatar })); setCropFile(null); notify('头像更换成功', 'success'); }} notify={notify} />}
  </main>;
}

const VISIBILITY_OPTIONS = [
  { value: 'public', label: '所有人' },
  { value: 'friends', label: '仅好友' },
  { value: 'private', label: '仅自己' },
] as const;
const VISIBILITY_DESCRIPTION: Record<RecordsVisibility, string> = {
  public: '所有玩家都能查看你的对局回顾与胜率统计。',
  friends: '只有你的好友能查看你的对局回顾与胜率统计。',
  private: '对局回顾与胜率统计只有你自己能看到。',
};
const VISIBILITY_NOTICE: Record<RecordsVisibility, string> = {
  public: '战绩与胜率已对所有人可见',
  friends: '战绩与胜率仅好友可见',
  private: '战绩与胜率仅自己可见',
};

function ProfilePrivacy({ profile, transport, onUpdate, notify }: {
  profile: UserProfile; transport: ProfileTransport; onUpdate: (profile: UserProfile) => void; notify: Notify;
}) {
  const [busy, setBusy] = useState(false);
  const current = profile.recordsVisibility ?? 'public';
  async function choose(next: RecordsVisibility) {
    if (busy || next === current) return;
    setBusy(true);
    try {
      const updated = await transport.updateProfile(profile, { recordsVisibility: next });
      onUpdate(updated);
      notify(VISIBILITY_NOTICE[next], 'success');
    } catch (failure) {
      notify(failure instanceof Error ? failure.message : '隐私设置保存失败，请稍后重试', 'error');
    } finally { setBusy(false); }
  }
  return <div className="profile-privacy">
    <div>
      <span><EyeOff size={16} />战绩与胜率</span>
      <p className="muted">{VISIBILITY_DESCRIPTION[current]}</p>
    </div>
    <div className="profile-visibility-options" role="radiogroup" aria-label="战绩与胜率可见范围">
      {VISIBILITY_OPTIONS.map(option => <button key={option.value} type="button" role="radio"
        aria-checked={current === option.value} disabled={busy} onClick={() => void choose(option.value)}>
        {option.label}
      </button>)}
    </div>
  </div>;
}

function RemoteHistory({ onHome }: { onHome: () => void }) {
  return <div className="panel"><EmptyState icon={<FileClock size={34} />} title="暂无对局回顾服务" description="当前服务尚未提供历史对局与回放。" /><div className="empty-actions"><button type="button" className="button button--secondary" onClick={onHome}>前往大厅</button></div></div>;
}

function RemoteStats() {
  return <><div className="stat-overview">{[{ label: '总对局数', suffix: '场' }, { label: '总胜率', suffix: '%' }, { label: '善良阵营胜率', suffix: '%' }, { label: '邪恶阵营胜率', suffix: '%' }].map(item => <div className="stat-card" key={item.label}><p>{item.label}</p><strong><span className="muted">—</span><small>{item.suffix}</small></strong></div>)}</div><div className="panel role-stat-panel"><div className="section-heading"><h2>角色足迹</h2><span className="muted">等待战绩数据接入</span></div><EmptyState icon={<Trophy size={34} />} title="对局统计即将开放" description="当前服务尚未提供战绩统计。" /></div></>;
}

function AvatarCrop({ file, onClose, onSave, notify }: { file: File; onClose: () => void; onSave: (avatar: string) => Promise<void>; notify: Notify }) {
  const [zoom, setZoom] = useState(1);
  const [x, setX] = useState(0);
  const [y, setY] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const source = useRef<HTMLImageElement | null>(null);
  useEffect(() => { const url = URL.createObjectURL(file); const image = new Image(); image.onload = () => { source.current = image; setLoaded(true); }; image.onerror = () => { notify('无法读取这张图片，请选择其他图片', 'error'); onClose(); }; image.src = url; return () => { image.onload = null; image.onerror = null; URL.revokeObjectURL(url); }; }, [file]);
  useEffect(() => { const image = source.current; const context = canvas.current?.getContext('2d'); if (!loaded || !image || !context) return; const size = Math.min(image.naturalWidth, image.naturalHeight) / zoom; const left = (image.naturalWidth - size) * (x + 100) / 200; const top = (image.naturalHeight - size) * (y + 100) / 200; context.clearRect(0, 0, 384, 384); context.drawImage(image, left, top, size, size, 0, 0, 384, 384); }, [loaded, zoom, x, y]);
  async function save() {
    if (!canvas.current || !loaded || saving) return;
    setSaving(true);
    try {
      const output = document.createElement('canvas');
      output.width = AVATAR_SIZE;
      output.height = AVATAR_SIZE;
      output.getContext('2d')!.drawImage(canvas.current, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
      await onSave(encodeAvatar(output));
    } catch (failure) { notify(failure instanceof Error ? failure.message : '头像上传失败，请稍后重试', 'error'); } finally { setSaving(false); }
  }

  return <Modal title="裁剪头像" onClose={onClose} dismissible={!saving} footer={<><button type="button" className="button button--ghost" onClick={onClose} disabled={saving}>取消</button><button type="button" className="button button--primary" onClick={() => void save()} disabled={!loaded || saving}>{saving ? '保存中…' : '确认头像'}</button></>}><p className="muted">调整正方形裁剪范围，头像将以圆形展示。</p><div className="avatar-crop-canvas">{!loaded && <ImagePlus size={30} />}<canvas ref={canvas} width={384} height={384} aria-label="头像裁剪预览" /></div><div className="crop-controls"><Field label="缩放"><input type="range" min="1" max="3" step="0.05" value={zoom} onChange={event => setZoom(Number(event.target.value))} /></Field><Field label="水平位置"><input type="range" min="-100" max="100" value={x} onChange={event => setX(Number(event.target.value))} /></Field><Field label="垂直位置"><input type="range" min="-100" max="100" value={y} onChange={event => setY(Number(event.target.value))} /></Field></div><p className="stats-note">头像会压缩为 256×256 并保存到当前登录的账号资料中。</p></Modal>;
}
