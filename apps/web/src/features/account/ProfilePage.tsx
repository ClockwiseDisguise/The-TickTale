import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Camera, Check, FileClock, Frame, IdCard, ImagePlus, LoaderCircle, MessageSquare, Pencil, Trophy, UserRound } from 'lucide-react';
import type { AvatarFrameDto, BubbleThemeDto } from '@ticktale/protocol';
import { MotionTabs, preservePanelViewport, usePanelMotion } from '../../shared/motion';
import { Field } from '../../shared/ui/Field';
import { Modal } from '../../shared/ui/Modal';
import type { ProfilePatch, RoomEntry, UserProfile } from '../../shared/types';
import type { Notify } from '../../shared/ui/useToast';
import { GameStats } from './Records';
import { GameArchive } from '../records/GameArchive';
import { AvatarFramePicker } from './AvatarFramePicker';
import { BubbleThemePicker } from './BubbleThemePicker';
import { FramedAvatar } from './FramedAvatar';
import { AVATAR_SIZE, encodeAvatar } from './avatarImage';
import { listAvatarFrames, listBubbleThemes } from './remoteTransport';
import { maskEmail, validateAvatar, validateDisplayName } from './validation';

const formatDate = (time: number) => new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(time);

export interface ProfileTransport {
  updateProfile(profile: UserProfile, patch: ProfilePatch): Promise<UserProfile>;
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
  const [framePickerOpen, setFramePickerOpen] = useState(false);
  const [frames, setFrames] = useState<AvatarFrameDto[] | null>(null);
  const [framesError, setFramesError] = useState('');
  const [themePickerOpen, setThemePickerOpen] = useState(false);
  const [themes, setThemes] = useState<BubbleThemeDto[] | null>(null);
  const [themesError, setThemesError] = useState('');
  const [catalogRevision, setCatalogRevision] = useState(0);
  const profilePanel = useRef<HTMLElement>(null);
  usePanelMotion(profilePanel, tab);
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => { setNickname(profile.displayName); }, [profile.displayName]);
  useEffect(() => {
    let active = true;
    setFramesError('');
    setThemesError('');
    void listAvatarFrames().then(
      data => { if (active) setFrames(data.frames); },
      () => { if (active) setFramesError('暂时无法读取头像框列表，请重试。'); },
    );
    void listBubbleThemes().then(
      data => { if (active) setThemes(data.themes); },
      () => { if (active) setThemesError('暂时无法读取气泡主题列表，请重试。'); },
    );
    return () => { active = false; };
  }, [catalogRevision]);
  const currentFrame = frames?.find(frame => frame.id === profile.avatarFrameId);
  const currentTheme = themes?.find(theme => theme.id === profile.bubbleThemeId);
  function openFramePicker() {
    setFramePickerOpen(true);
    setCatalogRevision(value => value + 1);
  }
  function openThemePicker() {
    setThemePickerOpen(true);
    setCatalogRevision(value => value + 1);
  }
  function changeTab(next: ProfileTab) {
    if (next === tab) return;
    preservePanelViewport(profilePanel.current);
    setTab(next);
  }
  async function saveName() {
    const error = validateDisplayName(nickname); setNameError(error); if (error || busy) return;
    setBusy(true);
    try { onUpdate(await transport.updateProfile(profile, { displayName: nickname })); setEditing(false); notify('昵称修改成功', 'success'); }
    catch (failure) { notify(failure instanceof Error ? failure.message : '昵称修改失败，请稍后重试', 'error'); }
    finally { setBusy(false); }
  }
  return <main className="account-main profile-page"><button type="button" className="back-link" onClick={onHome}><ArrowLeft size={16} />返回大厅</button>
    <div className="profile-heading"><div><h1>个人主页</h1><p className="muted">你的名字，你的故事，你走过的每一个夜晚。</p></div>{activeRoom && <button className="button button--secondary" type="button" onClick={onResume}>返回未结束的房间<ArrowRight size={16} /></button>}</div>
    <MotionTabs activeKey={tab} className="profile-tabs" label="个人主页模块">{([{ id: 'info', text: '个人信息', Icon: UserRound }, { id: 'history', text: '我的对局', Icon: FileClock }, { id: 'stats', text: '胜率统计', Icon: Trophy }] as const).map(({ id, text, Icon }) => <button key={id} id={`profile-tab-${id}`} type="button" role="tab" aria-selected={tab === id} aria-controls={`profile-panel-${id}`} tabIndex={tab === id ? 0 : -1} onClick={() => changeTab(id)}><Icon size={18} />{text}</button>)}</MotionTabs>
    <section ref={profilePanel} role="tabpanel" id={`profile-panel-${tab}`} aria-labelledby={`profile-tab-${tab}`} className="profile-body">
      {tab === 'info' ? <div className="profile-info-layout"><aside className="profile-avatar-card panel"><FramedAvatar profile={profile} frame={currentFrame} size={110} /><h2>{profile.displayName}</h2><span className="muted">@{profile.username}</span><div className="profile-avatar-actions"><button type="button" className="button button--secondary" onClick={() => fileInput.current?.click()}><Camera size={17} />更换头像</button><button type="button" className="button button--ghost" onClick={openFramePicker}><Frame size={17} />换头像框</button><button type="button" className="button button--ghost" onClick={openThemePicker}><MessageSquare size={17} />气泡主题</button></div><p className="profile-avatar-frame">{currentFrame ? `头像框：${currentFrame.name}` : '当前未佩戴头像框'}</p><p className="profile-avatar-frame">{currentTheme ? `气泡主题：${currentTheme.name}` : '当前使用原生气泡'}</p><p>JPG / PNG / GIF / WebP<br />最大 8MB，保存时自动压缩</p><input ref={fileInput} type="file" className="sr-only" accept="image/jpeg,image/png,image/gif,image/webp" aria-label="选择头像图片" onChange={event => { const file = event.target.files?.[0]; if (file) { const error = validateAvatar(file); if (error) notify(error, 'error'); else setCropFile(file); } event.target.value = ''; }} /></aside><div className="profile-details panel"><div className="section-heading"><div><h2>个人信息</h2><p>让每一位同伴记住你的名字。</p></div><IdCard size={22} className="gold" /></div><dl className="profile-data"><div><dt>邮箱</dt><dd>{profile.email ? maskEmail(profile.email) : <span className="muted">未绑定</span>}<small>如需更改请联系管理员</small></dd></div><div><dt>用户名</dt><dd>{profile.username}<small>用户名注册后不可更改</small></dd></div><div><dt>昵称</dt><dd>{editing ? <div className="nickname-editor"><Field label="新昵称" error={nameError}><input value={nickname} autoFocus maxLength={48} onChange={event => { setNickname(event.target.value); setNameError(undefined); }} onBlur={() => setNameError(validateDisplayName(nickname))} /></Field><div className="button-row"><button type="button" className="button button--primary button--small" disabled={busy || !!validateDisplayName(nickname)} onClick={() => void saveName()}>{busy ? <LoaderCircle className="spin" size={15} /> : <Check size={15} />}保存</button><button type="button" className="button button--ghost button--small" onClick={() => { setEditing(false); setNickname(profile.displayName); setNameError(undefined); }}>取消</button></div></div> : <span className="nickname-view">{profile.displayName}<button type="button" className="icon-button" aria-label="编辑昵称" onClick={() => { setNickname(profile.displayName); setEditing(true); }}><Pencil size={16} /></button></span>}</dd></div><div><dt>注册时间</dt><dd>{formatDate(profile.createdAt)}</dd></div></dl></div></div> : <>
        {tab === 'history' ? <GameArchive key={profile.id} /> : <GameStats accountId={profile.id} />}
      </>}
    </section>
    {cropFile && <AvatarCrop file={cropFile} onClose={() => setCropFile(null)} onSave={async avatar => { onUpdate(await transport.updateProfile(profile, { avatar })); setCropFile(null); notify('头像更换成功', 'success'); }} notify={notify} />}
    {framePickerOpen && <AvatarFramePicker profile={profile} frames={frames} loading={frames === null} loadError={framesError}
      onRetry={() => setCatalogRevision(value => value + 1)} transport={transport} onUpdated={onUpdate}
      onClose={() => setFramePickerOpen(false)} notify={notify} />}
    {themePickerOpen && <BubbleThemePicker profile={profile} themes={themes} loading={themes === null} loadError={themesError}
      onRetry={() => setCatalogRevision(value => value + 1)} transport={transport} onUpdated={onUpdate}
      onClose={() => setThemePickerOpen(false)} notify={notify} />}
  </main>;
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

  return <Modal title="裁剪头像" onClose={onClose} dismissible={!saving} footer={<><button type="button" className="button button--ghost" onClick={onClose} disabled={saving}>取消</button><button type="button" className="button button--primary" onClick={() => void save()} disabled={!loaded || saving}>{saving ? '保存中…' : '确认头像'}</button></>}><p className="muted">调整正方形裁剪范围，头像将以圆形展示。</p><div className="avatar-crop-canvas">{!loaded && <ImagePlus size={30} />}<canvas ref={canvas} width={384} height={384} aria-label="头像裁剪预览" /></div><div className="crop-controls"><Field label="缩放"><input type="range" min="1" max="3" step="0.05" value={zoom} onChange={event => setZoom(Number(event.target.value))} /></Field><Field label="水平位置"><input type="range" min="-100" max="100" value={x} onChange={event => setX(Number(event.target.value))} /></Field><Field label="垂直位置"><input type="range" min="-100" max="100" value={y} onChange={event => setY(Number(event.target.value))} /></Field></div><p className="stats-note">头像会自动压缩后保存到当前账号，兼顾清晰度与加载速度。</p></Modal>;
}
