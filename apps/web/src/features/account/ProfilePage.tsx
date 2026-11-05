import { useEffect, useRef, useState } from 'react';
import { ArrowDownUp, ArrowLeft, ArrowRight, Camera, Check, ChevronLeft, ChevronRight, Clock, FileClock, ImagePlus, LoaderCircle, Pencil, Shield, Trophy, UserRound } from 'lucide-react';
import { MotionTabs, usePanelMotion } from '../../shared/motion';
import { Avatar, EmptyState, Field, Modal } from '../../shared/ui';
import type { RoomEntry, UserProfile } from '../../shared/types';
import type { Notify } from './AuthForms';
import { maskEmail, validateAvatar, validateDisplayName } from './validation';
import { DEMO_MATCHES, summarizeMatches } from './statistics';
import { readDemoMatches } from '../../shared/matchHistory';
import type { DemoMatchRecord as MatchRecord } from '../../shared/matchHistory';

const formatDate = (time: number) => new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(time);

export interface ProfileTransport {
  updateProfile(profile: UserProfile, patch: { displayName?: string; avatar?: string }): Promise<UserProfile>;
}

type ProfileTab = 'info' | 'history' | 'stats';

export function ProfilePage({ profile, transport, remote = false, onUpdate, onHome, activeRoom, onResume, notify }: {
  profile: UserProfile; transport: ProfileTransport; remote?: boolean; onUpdate: (profile: UserProfile) => void;
  onHome: () => void; activeRoom: RoomEntry | null; onResume: () => void; notify: Notify;
}) {
  const [tab, setTab] = useState<ProfileTab>('info');
  const [editing, setEditing] = useState(false);
  const [nickname, setNickname] = useState(profile.displayName);
  const [nameError, setNameError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [sample, setSample] = useState(false);
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<'count' | 'winRate'>('count');
  const [descending, setDescending] = useState(true);
  const [detail, setDetail] = useState<MatchRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const profilePanel = useRef<HTMLElement>(null);
  usePanelMotion(profilePanel, tab);
  const fileInput = useRef<HTMLInputElement>(null);
  const records = remote ? null : sample ? DEMO_MATCHES : readDemoMatches(profile.id);
  const stats = records ? summarizeMatches(records) : null;
  useEffect(() => { const timer = setTimeout(() => setLoading(false), 300); return () => clearTimeout(timer); }, []);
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
      {loading ? <div className="account-skeleton" aria-label="正在加载个人资料"><span /><span /><span /></div> : tab === 'info' ? <div className="profile-info-layout"><aside className="profile-avatar-card panel"><Avatar profile={profile} size={110} /><h2>{profile.displayName}</h2><span className="muted">@{profile.username}</span><button type="button" className="button button--secondary" onClick={() => fileInput.current?.click()}><Camera size={17} />更换头像</button><p>JPG / PNG / GIF / WebP<br />最大 2MB</p><input ref={fileInput} type="file" className="sr-only" accept="image/jpeg,image/png,image/gif,image/webp" aria-label="选择头像图片" onChange={event => { const file = event.target.files?.[0]; if (file) { const error = validateAvatar(file); if (error) notify(error, 'error'); else setCropFile(file); } event.target.value = ''; }} /></aside><div className="profile-details panel"><div className="section-heading"><div><h2>个人信息</h2><p>让每一位同伴记住你的名字。</p></div><Shield size={22} className="gold" /></div><dl className="profile-data"><div><dt>邮箱</dt><dd>{profile.email ? maskEmail(profile.email) : <span className="muted">未绑定</span>}<small>{remote ? '演示账号的邮箱仅用于展示' : '如需更改请联系管理员（预留）'}</small></dd></div><div><dt>用户名</dt><dd>{profile.username}<small>用户名注册后不可更改</small></dd></div><div><dt>昵称</dt><dd>{editing ? <div className="nickname-editor"><Field label="新昵称" error={nameError}><input value={nickname} autoFocus maxLength={16} onChange={event => { setNickname(event.target.value); setNameError(undefined); }} onBlur={() => setNameError(validateDisplayName(nickname))} /></Field><div className="button-row"><button type="button" className="button button--primary button--small" disabled={busy || !!validateDisplayName(nickname)} onClick={() => void saveName()}>{busy ? <LoaderCircle className="spin" size={15} /> : <Check size={15} />}保存</button><button type="button" className="button button--ghost button--small" onClick={() => { setEditing(false); setNickname(profile.displayName); setNameError(undefined); }}>取消</button></div></div> : <span className="nickname-view">{profile.displayName}<button type="button" className="icon-button" aria-label="编辑昵称" onClick={() => { setNickname(profile.displayName); setEditing(true); }}><Pencil size={16} /></button></span>}</dd></div><div><dt>注册时间</dt><dd>{formatDate(profile.createdAt)}</dd></div></dl><div className="profile-security"><span><Shield size={16} />账号安全</span><button className="text-button" type="button" onClick={() => notify('修改密码功能开发中')}>修改密码<ArrowRight size={14} /></button></div></div></div> : <>
        {remote ? <div className="profile-data-source"><span>联机演示暂不保存已结算对局与统计数据。</span></div> : <div className="profile-data-source"><span>{sample ? '当前展示的是示例记录，用于体验完整回顾和统计。' : '已结算的对局会记录在这里。'}</span><button className="text-button" type="button" onClick={() => { setSample(!sample); setPage(1); }}>{sample ? '查看我的记录' : '查看示例数据'}</button></div>}
        {tab === 'history' ? remote ? <RemoteHistory onHome={onHome} /> : records && records.length ? <><div className="match-table-wrap panel"><table className="match-table"><thead><tr><th>对局时间</th><th>剧本</th><th>人数</th><th>我的角色</th><th>阵营</th><th>结果</th><th><span className="sr-only">详情</span></th></tr></thead><tbody>{records.slice((page - 1) * 20, page * 20).map(match => <tr key={match.id}><td>{formatDate(match.time)}</td><td>{match.script}</td><td>{match.playerCount} 人</td><td>{match.role}</td><td><span className={`faction-label faction-label--${match.faction}`}>{match.faction === 'good' ? '善良' : '邪恶'}</span></td><td><span className={match.result === 'win' ? 'text-success' : 'muted'}>{match.result === 'aborted' ? '异常终止' : match.result === 'win' ? '胜利' : '失败'}</span></td><td><button type="button" className="text-button" onClick={() => setDetail(match)} aria-label={`查看 ${formatDate(match.time)} 的对局详情`}>回顾<ArrowRight size={14} /></button></td></tr>)}</tbody></table></div><div className="pagination"><span>共 {records.length} 场 · 每页 20 条</span><div><button type="button" className="icon-button" aria-label="上一页" disabled={page === 1} onClick={() => setPage(page - 1)}><ChevronLeft size={18} /></button><span>{page} / {Math.ceil(records.length / 20)}</span><button type="button" className="icon-button" aria-label="下一页" disabled={page * 20 >= records.length} onClick={() => setPage(page + 1)}><ChevronRight size={18} /></button></div></div></> : <EmptyHistory onHome={onHome} /> : remote ? <RemoteStats /> : stats && stats.total ? <LocalStats stats={stats} sort={sort} descending={descending} setSort={setSort} setDescending={setDescending} /> : <EmptyStats onHome={onHome} />}
      </>}
    </section>
    {cropFile && <AvatarCrop file={cropFile} remote={remote} onClose={() => setCropFile(null)} onSave={async avatar => { onUpdate(await transport.updateProfile(profile, { avatar })); setCropFile(null); notify('头像更换成功', 'success'); }} notify={notify} />}
    {detail && <MatchDetail match={detail} onClose={() => setDetail(null)} />}
  </main>;
}

function EmptyHistory({ onHome }: { onHome: () => void }) {
  return <div className="panel"><EmptyState icon={<FileClock size={34} />} title="暂无对局记录" description="故事尚未开始。去大厅加入一局游戏吧。" /><div className="empty-actions"><button type="button" className="button button--secondary" onClick={onHome}>前往大厅</button></div></div>;
}

function EmptyStats({ onHome }: { onHome: () => void }) {
  return <div className="panel"><EmptyState icon={<Trophy size={34} />} title="暂无统计数据，快去开始一局游戏吧！" /><div className="empty-actions"><button type="button" className="button button--secondary" onClick={onHome}>前往大厅</button></div></div>;
}

function RemoteHistory({ onHome }: { onHome: () => void }) {
  return <div className="panel"><EmptyState icon={<FileClock size={34} />} title="联机对局回顾即将开放" description="当前联机演示只保留进行中的房间；对局结算记录与回放接入后会出现在这里。" /><div className="empty-actions"><button type="button" className="button button--secondary" onClick={onHome}>前往大厅</button></div></div>;
}

function RemoteStats() {
  return <><div className="stat-overview">{[{ label: '总对局数', suffix: '场' }, { label: '总胜率', suffix: '%' }, { label: '善良阵营胜率', suffix: '%' }, { label: '邪恶阵营胜率', suffix: '%' }].map(item => <div className="stat-card" key={item.label}><p>{item.label}</p><strong><span className="muted">—</span><small>{item.suffix}</small></strong></div>)}</div><div className="panel role-stat-panel"><div className="section-heading"><h2>角色足迹</h2><span className="muted">等待战绩数据接入</span></div><EmptyState icon={<Trophy size={34} />} title="对局统计即将开放" description="联机演示暂不保存结算记录。战绩持久化完成后，这里会汇总总胜率、阵营胜率与各角色的使用次数。" /></div></>;
}

function LocalStats({ stats, sort, descending, setSort, setDescending }: {
  stats: ReturnType<typeof summarizeMatches>; sort: 'count' | 'winRate'; descending: boolean;
  setSort: (sort: 'count' | 'winRate') => void; setDescending: (descending: boolean) => void;
}) {
  return <><div className="stat-overview">{[{ label: '总对局数', value: stats.total, suffix: '场' }, { label: '总胜率', value: stats.winRate, suffix: '%' }, { label: '善良阵营胜率', value: stats.goodRate, suffix: '%' }, { label: '邪恶阵营胜率', value: stats.evilRate, suffix: '%' }].map(item => <div className="stat-card" key={item.label}><p>{item.label}</p><strong>{item.value}<small>{item.suffix}</small></strong></div>)}</div><div className="panel role-stat-panel"><div className="section-heading"><h2>角色足迹</h2><span className="muted">异常终止的对局不计入统计</span></div><table className="match-table"><thead><tr><th>角色</th><th><button type="button" className="text-button" onClick={() => { setSort('count'); setDescending(sort === 'count' ? !descending : true); }}>使用次数<ArrowDownUp size={13} /></button></th><th><button type="button" className="text-button" onClick={() => { setSort('winRate'); setDescending(sort === 'winRate' ? !descending : true); }}>胜率<ArrowDownUp size={13} /></button></th></tr></thead><tbody>{[...stats.roles].sort((a, b) => (descending ? -1 : 1) * (a[sort] - b[sort])).map(role => <tr key={role.role}><td>{role.role}</td><td>{role.count} 场</td><td><div className="win-rate"><span className="win-rate__track"><span style={{ width: `${role.winRate}%` }} /></span>{role.winRate}%</div></td></tr>)}</tbody></table><p className="stats-note">统计基于已结算记录生成；完成结算后异步更新。</p></div></>;
}

function AvatarCrop({ file, remote = false, onClose, onSave, notify }: { file: File; remote?: boolean; onClose: () => void; onSave: (avatar: string) => Promise<void>; notify: Notify }) {
  const [zoom, setZoom] = useState(1);
  const [x, setX] = useState(0);
  const [y, setY] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const source = useRef<HTMLImageElement | null>(null);
  useEffect(() => { const url = URL.createObjectURL(file); const image = new Image(); image.onload = () => { source.current = image; setLoaded(true); }; image.onerror = () => { notify('无法读取这张图片，请选择其他图片', 'error'); onClose(); }; image.src = url; return () => { image.onload = null; image.onerror = null; URL.revokeObjectURL(url); }; }, [file]);
  useEffect(() => { const image = source.current; const context = canvas.current?.getContext('2d'); if (!loaded || !image || !context) return; const size = Math.min(image.naturalWidth, image.naturalHeight) / zoom; const left = (image.naturalWidth - size) * (x + 100) / 200; const top = (image.naturalHeight - size) * (y + 100) / 200; context.clearRect(0, 0, 384, 384); context.drawImage(image, left, top, size, size, 0, 0, 384, 384); }, [loaded, zoom, x, y]);
  async function save() { if (!canvas.current || !loaded || progress !== null) return; setProgress(15); try { const avatar = canvas.current.toDataURL('image/webp', .9); await new Promise(resolve => setTimeout(resolve, 200)); setProgress(65); await new Promise(resolve => setTimeout(resolve, 200)); setProgress(100); await onSave(avatar); } catch (failure) { setProgress(null); notify(failure instanceof Error ? failure.message : '头像上传失败，请稍后重试', 'error'); } }
  return <Modal title="裁剪头像" onClose={onClose} dismissible={progress === null} footer={<><button type="button" className="button button--ghost" onClick={onClose} disabled={progress !== null}>取消</button><button type="button" className="button button--primary" onClick={() => void save()} disabled={!loaded || progress !== null}>{progress !== null ? `保存中 ${progress}%` : '确认头像'}</button></>}><p className="muted">调整正方形裁剪范围，头像将以圆形展示。</p><div className="avatar-crop-canvas">{!loaded && <ImagePlus size={30} />}<canvas ref={canvas} width={384} height={384} aria-label="头像裁剪预览" /></div><div className="crop-controls"><Field label="缩放"><input type="range" min="1" max="3" step="0.05" value={zoom} onChange={event => setZoom(Number(event.target.value))} /></Field><Field label="水平位置"><input type="range" min="-100" max="100" value={x} onChange={event => setX(Number(event.target.value))} /></Field><Field label="垂直位置"><input type="range" min="-100" max="100" value={y} onChange={event => setY(Number(event.target.value))} /></Field></div>{progress !== null && <progress className="avatar-progress" max={100} value={progress} aria-label="头像保存进度" />}<p className="stats-note">{remote ? '头像会保存到当前登录的账号资料中。' : '本地演示：裁剪结果保存在当前浏览器标签页中。'}</p></Modal>;
}

export function MatchDetail({ match, onClose }: { match: MatchRecord; onClose: () => void }) {
  const seats = match.seats ?? [];
  const events = match.events ?? [];
  return <Modal title={match.id.startsWith('sample-') ? '对局回顾 · 示例记录' : '对局回顾 · 本地对局'} onClose={onClose} footer={<button type="button" className="button button--secondary" onClick={onClose}>关闭回顾</button>}>
    <div className="match-detail-heading"><h3>{match.script}</h3><p><Clock size={14} />{formatDate(match.time)} · {match.duration} 分钟 · {match.playerCount} 人</p></div>
    <p className="detail-privacy"><Shield size={15} />仅展示对局结束后的公开信息，不包含他人私密能力日志。</p>
    {seats.length ? <div className="match-table-wrap"><table className="match-table"><thead><tr><th>座位 / 玩家</th><th>角色</th><th>阵营</th><th>状态</th></tr></thead><tbody>{seats.map(seat => <tr key={seat.seat}><td>{seat.seat} · {seat.name}</td><td>{seat.role}</td><td>{seat.faction === 'evil' ? '邪恶' : '善良'}</td><td>{seat.alive ? '存活' : '死亡'}</td></tr>)}</tbody></table></div> : <EmptyState title="该记录未保存玩家详情" />}
    <h3 className="timeline-title">公开事件时间线</h3>
    {events.length ? <ol className="match-timeline">{events.map((event, index) => <li key={`${event.phase}-${index}`}><span>{event.phase}</span><p>{event.text}</p></li>)}</ol> : <EmptyState title="暂无已保存的公开事件" />}
  </Modal>;
}
