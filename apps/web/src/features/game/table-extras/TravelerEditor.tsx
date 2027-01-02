import { useCopy } from '../../../shared/i18n';
import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import type { TravelerView } from '@ticktale/core';
import { Modal } from '../../../shared/ui/Modal';
import type { Faction } from '../model';
import { RoleGrid } from './RoleLibrary';
import { candidates, type TablePanel } from './table';
import type { TableControls } from './useTableExtras';

export function AssignedTeam({ person }: { person: TravelerView }) {
  const { t } = useCopy();
  if (!person.alignment) return null;
  return <span className="extras-assigned">阵营 · <span data-visitor={person.alignment}>
    {person.alignment === 'evil' ? t('邪恶') : t('善良')}
  </span></span>;
}

function EntryAlignment({ value, onChange }: { value: Faction; onChange(value: Faction): void }) {
  const { t } = useCopy();
  const evil = value === 'evil';
  return <div className="extras-explain">
    <label className="extras-alignment" data-visitor={value}>
      <span aria-hidden="true" data-active={!evil}>{t('善良')}</span>
      <span aria-hidden="true" data-active={evil}>{t('邪恶')}</span>
      <input type="range" min="0" max="1" step="1" value={evil ? 1 : 0}
        aria-label="入座阵营" aria-valuetext={evil ? t('邪恶') : t('善良')}
        onChange={event => onChange(event.currentTarget.value === '1' ? 'evil' : 'good')} />
    </label>
    <span>角色公开，阵营保密</span>
  </div>;
}

export function TravelerEditor({ controls, previous, entry, back }: {
  controls: TableControls; previous?: TravelerView; entry?: Extract<TablePanel, { page: 'add' }>; back(): void;
}) {
  const { t } = useCopy();
  const { snapshot, table, manual, blocked, arrange, commit, open } = controls;
  const { request, draft } = entry ?? {};
  const members = candidates(snapshot);
  const [accountId, setAccount] = useState(request ?? draft?.accountId ?? '');
  const [nickname, setNickname] = useState(draft?.name ?? '');
  const [alignment, setAlignment] = useState<Faction>(draft?.alignment ?? 'good');
  const [role, select] = useState(draft?.role ?? previous?.role);
  const seat = previous?.seat ?? table.nextSeat;
  const member = members.find(item => item.id === accountId);
  const name = previous?.name ?? (manual ? nickname.trim() : member?.name);
  const taken = table.travelers.filter(person => person.id !== previous?.id).map(person => person.role);
  const reserved = table.reservations?.map(person => person.role) ?? [];
  const available = !(previous ? blocked : controls.admissionBlocked) && !!name && !!role && !!seat
    && !taken.includes(role) && !reserved.includes(role) && (!request || table.requests?.includes(request));
  function submit() {
    if (!available || !role || !name || !seat) return;
    if (previous) {
      if (previous.role === role) return back();
      commit({ kind: 'edit', id: previous.id, role }, back, seat);
      return;
    }
    const candidate = { kind: 'admit' as const, seat, role, name, alignment, accountId: manual ? undefined : accountId };
    arrange(candidate, () => open({ page: 'add', request, draft: candidate }), !!request);
  }
  return <Modal title={previous ? '编辑旅行者' : request ? (table.canReserveTraveler ? t('预约入座') : '安排入座') : t('选择旅行者')} period="theme" onClose={back}
    footer={<div className="table-actions">
      <button type="button" className="table-subtle" onClick={back}><ArrowLeft size={15} />{t('返回')}</button>
      <button type="button" className="button button--primary" disabled={!available} onClick={submit}>
        {previous ? '保存修改' : '下一步 · 选座'}
      </button>
    </div>}>
    <div className="table-panel extras-catalog extras-edit">
      <div className="extras-profile">
        <strong>{seat ? `${seat}号` : '暂无空位'}</strong>
        {previous || request ? <b>{name}</b> : manual
          ? <input aria-label="玩家昵称" maxLength={10} placeholder="玩家昵称" value={nickname}
              onChange={event => setNickname(event.target.value)} />
          : <select aria-label="未落座成员" value={accountId} onChange={event => setAccount(event.target.value)}>
              <option value="">{members.length ? '选择未落座成员' : '暂无未落座成员'}</option>
              {members.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>}
        {previous && <AssignedTeam person={previous} />}
      </div>
      {!previous && <EntryAlignment value={alignment} onChange={setAlignment} />}
      {request && (!member || !table.requests?.includes(request)) && <div role="status">入座申请已失效</div>}
      <RoleGrid category="traveler" selected={role ? [role] : []} current={role} taken={taken} reserved={reserved} onChoose={select} />
    </div>
  </Modal>;
}
