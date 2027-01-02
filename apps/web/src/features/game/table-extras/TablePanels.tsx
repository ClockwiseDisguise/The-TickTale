import { useCopy } from '../../../shared/i18n';
import { ArrowRightLeft, ChevronRight, Undo2, UserPlus } from 'lucide-react';
import { MAX_TRAVELERS, type TravelerView } from '@ticktale/core';
import { extraRoleById } from '../../../shared/roles/roomCatalog';
import { Modal } from '../../../shared/ui/Modal';
import type { Seat } from '../model';
import { isPreparing } from '../model';
import { Exile } from './Exile';
import { Emblem, RoleLibrary } from './RoleLibrary';
import { AssignedTeam, TravelerEditor } from './TravelerEditor';
import { candidates, travelerAt, type TablePanel } from './table';
import type { TableControls } from './useTableExtras';
import './panels.css';

export function UndoChange({ controls }: { controls: TableControls }) {
  const { undo, blocked } = controls;
  return undo && <div className="extras-undo" role="status">
    <span>{undo.message}</span>
    <button type="button" disabled={blocked} onClick={undo.apply}><Undo2 size={14} />撤销</button>
  </div>;
}

function Manager({ controls }: { controls: TableControls }) {
  const { t } = useCopy();
  const { snapshot, table, open, blocked, admissionBlocked } = controls;
  const people = [...table.travelers].sort((a, b) => a.seat - b.seat);
  const reservations = table.reservations ?? [];
  const reserving = table.canReserveTraveler;
  const occupied = people.length + reservations.length;
  const full = occupied >= MAX_TRAVELERS || !table.nextSeat;
  const pending = candidates(snapshot).filter(member => table.requests?.includes(member.id));
  return <Modal title="本局管理" period="theme" onClose={() => open()}>
    <div className="table-panel extras-manage">
      {pending.map(member => <button type="button" className="extras-request" key={member.id} disabled={full || admissionBlocked}
        onClick={() => open({ page: 'add', request: member.id })}>
        <UserPlus size={19} /><strong>{member.name} 申请入座</strong>
        <small>{full ? '等待空位' : reserving ? t('预约入座') : table.locked ? '暂缓入座' : '安排入座'}</small><ChevronRight size={16} />
      </button>)}
      {table.locked && <div className="extras-locked" role="status">
        {reserving ? t('旅行者将在当前行动结束后自动入座。') : '当前无法调整座次和角色，请等待本次操作结束。'}
      </div>}
      <div className="extras-heading"><b>{t('旅行者')}</b><span>{occupied} / {MAX_TRAVELERS}</span>
        {full || (table.locked && !reserving) || (!controls.manual && !isPreparing(snapshot))
          ? <button type="button" onClick={() => open({ page: 'library' })}>查看角色库 <ChevronRight size={14} /></button>
          : <button type="button" disabled={admissionBlocked} onClick={() => open({ page: 'add' })}>
            {t('选择旅行者')} <ChevronRight size={14} />
          </button>}
      </div>
      <div className="extras-lineup">
        {people.map(person => {
          const role = extraRoleById(person.role);
          return <button key={person.id} type="button" className="extras-record extras-person" data-visitor={person.alignment ?? 'public'}
            aria-label={`管理${person.seat}号 ${person.name}`} aria-description={role?.name}
            onClick={() => open({ page: 'person', id: person.id, origin: 'manager' })}>
            <Emblem role={role} /><span className="extras-id">{person.seat}</span><b title={person.name}>{person.name}</b>
            <span className="extras-job">{role?.name}</span><ChevronRight size={16} strokeWidth={1.7} aria-hidden="true" />
          </button>;
        })}
        {reservations.map(person => {
          const role = extraRoleById(person.role);
          return <div className="extras-record extras-booking" key={person.accountId} data-visitor={person.alignment}>
            <Emblem role={role} /><span className="extras-id">{person.seat}</span>
            <b title={person.name}>{person.name}</b>
            <span className="extras-job">{role?.name}</span>
            <small>{t('已预约')}</small>
          </div>;
        })}
        {!people.length && !reservations.length && <small className="extras-empty">本局还没有旅行者</small>}
      </div>
      <div className="extras-heading"><b>传奇</b><span>{table.fabled.length}</span>
        <button type="button" disabled={blocked} onClick={() => open({ page: 'fabled' })}>{t('选择传奇')} <ChevronRight size={14} /></button>
      </div>
      <div className="extras-lineup extras-legends">
        {table.fabled.map(id => <button key={id} type="button" className="extras-record extras-legend"
          onClick={() => open({ page: 'legend', id, origin: 'manager' })}>
          <Emblem role={extraRoleById(id)} /><b>{extraRoleById(id)?.name}</b><ChevronRight size={16} strokeWidth={1.7} aria-hidden="true" />
        </button>)}
        {!table.fabled.length && <small className="extras-empty">本局还没有传奇</small>}
      </div>
      <UndoChange controls={controls} />
    </div>
  </Modal>;
}

type PersonPanel = Extract<TablePanel, { page: 'person' | 'leave' | 'edit' }>;

function EditLink({ controls, panel }: { controls: TableControls; panel: PersonPanel }) {
  return <button type="button" className="extras-edit-link" disabled={controls.blocked}
    onClick={() => controls.open({ ...panel, page: 'edit' })}>编辑角色 <ChevronRight size={14} aria-hidden="true" /></button>;
}

function TravelerActions({ controls, person, panel }: { controls: TableControls; person: TravelerView; panel: PersonPanel }) {
  const history = panel.origin === 'history';
  const { open, blocked, arrange, backTo } = controls;
  return <div className={`table-actions${history ? ' extras-history-actions' : ''}`}>
    <button type="button" className="table-subtle table-warn" disabled={blocked}
      onClick={() => open({ ...panel, page: 'leave' })}>{history ? '离席' : '安排离席'}</button>
    {history && <div className="table-align"><EditLink controls={controls} panel={panel} /></div>}
    <button type="button" className="button button--primary" disabled={blocked}
      onClick={() => arrange({ ...person, kind: 'move' }, () => backTo(panel))}>
      <ArrowRightLeft size={16} />调整座位
    </button>
  </div>;
}

export function historyActions(controls: TableControls | undefined, seat: Seat) {
  const person = controls && travelerAt(controls.snapshot, seat);
  if (!person || !controls?.manager || controls.selection) return;
  return <TravelerActions controls={controls} person={person} panel={{ page: 'person', id: person.id, origin: 'history' }} />;
}

function TravelerDetail({ controls, panel, person }: {
  controls: TableControls; panel: PersonPanel; person: TravelerView;
}) {
  const { t } = useCopy();
  const { snapshot, send, blocked, manager, open, commit, backTo, manage } = controls;
  const role = extraRoleById(person.role);
  const seat = snapshot.seats.find(item => item.number === person.seat);
  const back = panel.origin === 'manager' ? manage : () => open();
  const stay = () => backTo(panel);
  if (panel.page === 'edit') return <TravelerEditor controls={controls} previous={person} back={stay} />;
  if (panel.page === 'leave') return <Modal title="确认离席" period="theme" onClose={stay} footer={<div className="table-actions">
    <button type="button" className="button button--secondary" onClick={stay}>{t('取消')}</button>
    <button type="button" className="button button--primary" disabled={blocked}
      onClick={() => commit({ kind: 'depart', id: person.id }, back)}>确认离席</button>
  </div>}>
    <div className="table-panel"><p>让 {person.seat} 号 {person.name}（{role?.name}）离席？其余玩家保留原座号。</p></div>
  </Modal>;
  return <Modal title={`${person.seat}号 · ${person.name}`} period="theme" onClose={back}
    footer={manager && <TravelerActions controls={controls} person={person} panel={panel} />}>
    <div className="table-panel">
      <div className="table-line"><Emblem role={role} /><div className="table-copy">
        <strong>旅行者 · <span className="extras-job" data-visitor={manager ? person.alignment : 'public'}>{role?.name}</span></strong>
        <small>{role?.text}</small>
      </div></div>
      {manager && <div className="table-align"><AssignedTeam person={person} /><EditLink controls={controls} panel={panel} /></div>}
      {seat && <Exile snapshot={snapshot} send={send} seat={seat} />}
    </div>
  </Modal>;
}

export function TablePanels({ controls }: { controls: TableControls }) {
  const { panel, table, manager, selection, blocked, open, commit, manage } = controls;
  if (!panel) return null;
  const close = () => open();
  const editable = manager && !selection;
  if (panel.page === 'all') return <Modal title={`本局传奇 · ${table.fabled.length}`} period="theme" onClose={close}
    footer={editable && <button type="button" className="button button--primary" onClick={manage}>本局管理</button>}>
    <div className="table-panel"><div className="table-rows">
      {table.fabled.map(id => {
        const role = extraRoleById(id);
        return <div className="table-line" key={id}><Emblem role={role} />
          <div className="table-copy"><strong>{role?.name}</strong><small>{role?.text}</small></div>
        </div>;
      })}
    </div></div>
  </Modal>;
  if (panel.page === 'legend') {
    const role = extraRoleById(panel.id);
    const back = editable && panel.origin === 'manager' ? manage : close;
    return <Modal title={`传奇 · ${role?.name}`} period="theme" onClose={back} footer={editable && <div className="table-actions">
      <button type="button" className="table-subtle table-warn" disabled={blocked || !table.fabled.includes(panel.id)}
        onClick={() => commit({ kind: 'fabled', roles: table.fabled.filter(id => id !== panel.id) }, back)}>移除此传奇</button>
      <button type="button" className="button button--primary" onClick={manage}>本局管理</button>
    </div>}>
      <div className="table-panel"><div className="table-line"><Emblem role={role} /><p>{role?.text}</p></div></div>
    </Modal>;
  }
  if (!editable && panel.page !== 'person') return null;
  if ('id' in panel) {
    const person = table.travelers.find(item => item.id === panel.id);
    if (person) return <TravelerDetail controls={controls} panel={panel} person={person} />;
    return <Modal title="旅行者已离席" period="theme" onClose={close}>请查看最新座次。</Modal>;
  }
  if (panel.page === 'add') return <TravelerEditor controls={controls} entry={panel} back={manage} />;
  if (panel.page === 'fabled' || panel.page === 'library') return <RoleLibrary controls={controls} readOnly={panel.page === 'library'} />;
  return <Manager controls={controls} />;
}
