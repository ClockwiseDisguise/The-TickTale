import { useCallback, useEffect, useRef, useState } from 'react';
import { isRoomCode } from '@ticktale/core';
import { Activity, AlertTriangle, AudioLines, Gauge, Headphones, Power, RefreshCw, Save, SlidersHorizontal } from 'lucide-react';
import { voiceDashboard, voiceSettings, type VoiceDashboard, type VoiceSettings } from '@ticktale/protocol/voice';
import { http, HttpFailure } from '../../shared/network';
import { Modal } from '../../shared/ui/Modal';
import { notify } from '../../shared/ui/useToast';
import './voice-admin.css';

type Room = VoiceDashboard['rooms'][number];
type Draft = { revision: string; fields: VoiceSettings; codes: string };
type Action = { kind: 'stop' | 'save' } | { kind: 'room'; room: Room };

export function VoiceMetrics({ data }: { data: VoiceDashboard }) {
  const { relay, rooms, settings } = data;
  const tables = rooms.filter(r => r.members > 0).length;
  const members = rooms.reduce((n, r) => n + r.members, 0);
  const mbps = relay?.outboundMbps;
  const warning = mbps != null && mbps >= settings.warningMbps;
  const memory = relay && relay.usedBytes * 100 / relay.totalBytes;
  const metrics = [
    { label: '语音房间', value: tables, unit: '/ ' + settings.maxRooms + ' 桌', level: tables * 100 / settings.maxRooms },
    { label: '在线人数', value: members, unit: '人' },
    { label: '连接延迟', value: relay?.rttMs, unit: 'ms' },
    { label: 'CPU', value: relay?.cpuPercent?.toFixed(1), unit: '%', level: relay?.cpuPercent },
    { label: '内存', value: memory?.toFixed(1), unit: '%', level: memory },
    { label: '出带宽', value: mbps?.toFixed(2), unit: 'Mbps', level: mbps == null ? null : mbps * 100 / settings.warningMbps },
  ];
  return <section className="va-monitor" aria-label="运行监控">
    <div className="va-monitor-title">
      <strong><Activity size={17} />北京转发节点</strong>
      <span className="va-state" data-active={!!relay}>{relay ? '在线' : '监控不可用'}</span>
    </div>
    <dl className="va-metrics">
      {metrics.map(m => <div key={m.label} data-high={m.label === '出带宽' && warning}>
        <dt>{m.label}</dt><dd>{m.value ?? '—'}{m.value != null && <small>{m.unit}</small>}</dd>
        {m.level != null && <div className="va-meter"><i style={{ width: Math.min(100, m.level) + '%' }} /></div>}
      </div>)}
    </dl>
    {warning && <p className="va-alert" role="alert"><AlertTriangle size={16} />北京出带宽已达到 {settings.warningMbps} Mbps 预警线。</p>}
    {!relay && <p className="va-hint">未能读取北京节点数据，请检查服务版本和控制连接。已连接人数仍由游戏服统计。</p>}
  </section>;
}

function Switch({ title, value, set }: { title: string; value: boolean; set(value: boolean): void }) {
  return <label className="va-switch">
    <span>{title}</span>
    <input type="checkbox" role="switch" checked={value} onChange={e => set(e.target.checked)} />
    <i aria-hidden="true" />
  </label>;
}

const limits = [
  ['maxRooms', '同时语音房间', '桌', 1, 64],
  ['maxMembers', '每桌语音人数', '人', 1, 64],
  ['warningMbps', '出带宽预警', 'Mbps', 0.1, 100000],
] as const;

function Editor({ data, draft, edit, save, busy }: {
  data: VoiceDashboard; draft?: Draft; edit(d?: Draft): void; save(): void; busy: boolean;
}) {
  const form = draft ?? { revision: data.revision, fields: data.settings, codes: data.settings.roomIds.join(' ') };
  const fields = form.fields;
  const update = (change: Partial<VoiceSettings>) => edit({ ...form, fields: { ...fields, ...change } });
  const conflict = form.revision !== data.revision;
  const selected = fields.scope === 'selected';
  const codes = fields.roomIds;
  const badIds = codes.length > 500 || codes.some(code => !isRoomCode(code)) || (selected && fields.enabled && !codes.length);
  const valid = voiceSettings.safeParse(fields).success;
  return <form className="va-editor" onSubmit={e => { e.preventDefault(); if (draft && valid && !conflict && !busy) save(); }}>
    <fieldset disabled={busy} className="va-columns">
      <section>
        <h3><SlidersHorizontal size={17} />开放与权限</h3>
        <Switch title="全站语音（公聊与私聊）" value={fields.enabled} set={enabled => update({ enabled })} />
        <div className="va-scope" role="radiogroup" aria-label="开放范围">
          {(['all', 'selected'] as const).map(scope => <label key={scope}>
            <input type="radio" name="voiceScope" checked={scope === fields.scope} onChange={() => {
              if (scope === 'all' && badIds) edit({ ...form, codes: '', fields: { ...fields, scope, roomIds: [] } });
              else update({ scope });
            }} />
            <span>{scope === 'all' ? '全部房间' : '指定房间'}</span>
          </label>)}
        </div>
        {selected && <label className="va-codes">开放房号
          <textarea aria-label="开放房号" placeholder="输入六位房号，多个房号用空格或逗号分隔" rows={2} value={form.codes} aria-invalid={badIds}
            onChange={e => {
              const text = e.target.value;
              const roomIds = [...new Set(text.split(/[\s,，、]+/).filter(Boolean))];
              edit({ ...form, codes: text, fields: { ...fields, roomIds } });
            }} />
          <small className={badIds ? 'va-invalid' : ''}>{badIds ? '请输入有效的六位房号，最多 500 个。' : '已指定 ' + codes.length + ' 个房号，房号可能重复使用。'}</small>
        </label>}
        <Switch title="允许观众收听公聊" value={fields.allowSpectators} set={allowSpectators => update({ allowSpectators })} />
        <Switch title="允许房主暂停本房语音" value={fields.allowHostControl} set={allowHostControl => update({ allowHostControl })} />
      </section>
      <section>
        <h3><Gauge size={17} />容量与预警</h3>
        {limits.map(([key, title, unit, min, max]) => <label className="va-number" key={key}>
          <span>{title}</span>
          <span className="va-input"><input type="number" inputMode={min < 1 ? 'decimal' : 'numeric'} aria-label={title}
            min={min} max={max} step={min} required value={Number.isNaN(fields[key]) ? '' : fields[key]}
            onChange={e => update({ [key]: e.target.valueAsNumber })} /><span>{unit}</span></span>
        </label>)}
        <p className="va-hint">每桌人数包含说书人和观众。降低上限只限制新加入，预警只在本页提示。</p>
      </section>
    </fieldset>
    {conflict && <p role="alert" className="va-invalid">设置已被其他管理员修改，请载入最新设置后重新编辑。</p>}
    {draft && !valid && !badIds && <p role="alert" className="va-invalid">桌数和人数应为 1 至 64 的整数，预警值应在 0.1 至 100000 Mbps 之间。</p>}
    <div className="va-save">
      <small>{draft ? '有未保存的修改' : data.storage === 'memory' ? '临时设置，服务重启后重置' : '保存后立即生效'}</small>
      {draft && <button type="button" className="button button--ghost" disabled={busy} onClick={() => edit()}>{conflict ? '载入最新设置' : '撤销修改'}</button>}
      <button className="button button--primary" type="submit" disabled={busy || conflict || !draft || !valid}><Save size={16} />保存设置</button>
    </div>
  </form>;
}

function RoomList({ rooms, busy, manage }: { rooms: Room[]; busy: boolean; manage(room: Room): void }) {
  return <section className="va-rooms">
    <h3><Headphones size={17} />语音房间 <small>{rooms.length}</small></h3>
    {!rooms.length && <div className="va-empty"><AudioLines size={20} />暂无通话中或已暂停的房间</div>}
    {rooms.map(room => <div className="va-room" key={room.roomId + '/' + room.createdAt}>
      <div><strong>{room.title}</strong><span>#{room.roomId}</span></div>
      <span className="va-state" data-active={!!room.members}>{room.adminPaused ? '管理员已停用' : room.hostPaused ? '房主已暂停' : room.members + ' 人在线'}</span>
      <button type="button" className="button button--secondary" disabled={busy} onClick={() => manage(room)}>{room.adminPaused ? '解除停用' : '停用本房'}</button>
    </div>)}
  </section>;
}

export function VoiceAdmin() {
  const [data, setData] = useState<VoiceDashboard>();
  const [draft, setDraft] = useState<Draft>();
  const [dialog, setDialog] = useState<Action>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [updated, setUpdated] = useState('');
  const seq = useRef(0);
  const writing = useRef(false);
  const suspended = useRef(false);
  const accept = useCallback((result: unknown) => {
    setData(voiceDashboard.parse(result));
    suspended.current = false;
    setUpdated(new Date().toLocaleTimeString('zh-CN', { hour12: false }));
    setError('');
  }, []);
  const failure = useCallback((e: unknown) => {
    if (e instanceof HttpFailure && [401, 403].includes(e.status)) {
      suspended.current = true;
      setData(undefined); setDraft(undefined); setDialog(undefined);
      setError('管理权限已失效，请重新登录管理员账号。');
    } else if (e instanceof HttpFailure && e.code === 'invalid-configuration') {
      suspended.current = true;
      setData(undefined); setError('语音服务尚未配置或初始化失败，请检查游戏服的语音连接与证书。');
    } else setError('无法刷新语音状态，请稍后重试。');
  }, []);
  const refresh = useCallback(async () => {
    if (writing.current) return;
    const request = ++seq.current;
    try {
      const result = await http('/admin/voice');
      if (request === seq.current) accept(result);
    } catch (e) { if (request === seq.current) failure(e); }
  }, [accept, failure]);
  useEffect(() => {
    const poll = () => { if (!document.hidden && !suspended.current) void refresh(); };
    void refresh();
    const timer = window.setInterval(poll, 5000);
    document.addEventListener('visibilitychange', poll);
    return () => { seq.current++; clearInterval(timer); document.removeEventListener('visibilitychange', poll); };
  }, [refresh]);

  async function execute(action: Action) {
    if (writing.current || !data) return;
    writing.current = true;
    const request = ++seq.current;
    setBusy(true);
    try {
      let result: unknown;
      if (action.kind === 'stop') result = await http('/admin/voice/stop', {});
      else if (action.kind === 'room') {
        const { roomId, createdAt, adminPaused } = action.room;
        result = await http('/admin/voice/room', { roomId, createdAt, paused: !adminPaused }, 'PUT');
      } else if (draft) result = await http('/admin/voice', { revision: draft.revision, settings: draft.fields }, 'PUT');
      if (request !== seq.current) return;
      accept(result);
      if (action.kind !== 'room') setDraft(undefined);
      notify(action.kind === 'stop' ? '全站语音已停用。' : '语音设置已更新。', 'success');
    } catch (e) {
      if (request !== seq.current) return;
      if (e instanceof HttpFailure && [401, 403].includes(e.status)) failure(e);
      else {
        notify(e instanceof HttpFailure && e.status === 409 ? '设置已更新，请重新载入。' : '未能确认保存结果，请刷新并检查当前状态。', 'error');
        writing.current = false;
        void refresh();
      }
    } finally { writing.current = false; setDialog(undefined); setBusy(false); }
  }

  const room = dialog?.kind === 'room' ? dialog.room : undefined;
  const title = room ? (room.adminPaused ? '解除本房停用？' : '停用本房语音？')
    : dialog?.kind === 'stop' ? '紧急停用全站语音？' : '确认修改语音权限？';
  return <div className="voice-admin">
    <div className="va-heading">
      <div className="va-title"><h2>语音管理</h2>
        <p>{data ? (data.settings.enabled ? data.settings.scope === 'all' ? '全部房间已开放' : '已开放 ' + data.settings.roomIds.length + ' 个房号' : '全站语音已关闭') : '公共语音'}
          {updated && ' · ' + updated + ' 更新'}</p></div>
      <div className="va-actions">
        <button type="button" className="text-button refresh-button" disabled={busy} onClick={refresh}><RefreshCw size={15} />刷新</button>
        <button type="button" className="button button--danger" disabled={busy || !data?.settings.enabled}
          onClick={() => setDialog({ kind: 'stop' })}><Power size={15} />紧急停用</button>
      </div>
    </div>
    {error && <p className="va-alert" role="alert">{error}</p>}
    {!error && !data && <p role="status">正在读取语音状态…</p>}
    {data && <>
      {data.storage === 'error' && <p className="va-alert" role="alert">设置文件异常，当前已停用语音。请核实存储权限并重新保存。</p>}
      <VoiceMetrics data={data} />
      <RoomList rooms={data.rooms} busy={busy} manage={room => setDialog({ kind: 'room', room })} />
      <Editor data={data} draft={draft} edit={setDraft} busy={busy} save={() => {
        if (!draft) return;
        const s = draft.fields;
        const kicking = data.settings.enabled && (!s.enabled || (data.settings.allowSpectators && !s.allowSpectators)
          || (s.scope === 'selected' && data.rooms.some(r => r.members && !s.roomIds.includes(r.roomId))));
        if (kicking) setDialog({ kind: 'save' });
        else void execute({ kind: 'save' });
      }} />
    </>}
    {dialog && <Modal title={title} dismissible={!busy} onClose={() => setDialog(undefined)}
      footer={<><button className="button button--ghost" disabled={busy} onClick={() => setDialog(undefined)}>取消</button>
        <button className={'button ' + (room?.adminPaused ? 'button--primary' : 'button--danger')} disabled={busy} onClick={() => execute(dialog)}>
          {room?.adminPaused ? '确认解除' : dialog.kind === 'save' ? '确认保存' : '确认停用'}</button></>}>
      <p>{room ? (room.adminPaused ? '「' + room.title + '」将重新遵循全站设置和房主的开关，成员需自行加入。'
        : '「' + room.title + '」将立即断开语音，直到管理员解除停用或房间解散。')
        : dialog.kind === 'stop' ? '所有房间将立即断开语音，未保存的修改将丢弃。已保存的范围和容量设置会保留。'
        : '失去语音权限的成员将立即断开相应通话。'}文字聊天与游戏不受影响。</p>
    </Modal>}
  </div>;
}
