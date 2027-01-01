import { useCopy } from '../../../shared/i18n';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { extraRoleById } from '../../../shared/roles/roomCatalog';
import { Emblem } from '../table-extras/RoleLibrary';
import { Modal } from '../../../shared/ui/Modal';
import { roleById } from '../../../shared/roles/catalog';
import { CharacterToken } from '../selection/SelectionTokens';
import { RoleName } from '../text/GameText';
import { playerName } from '../text/playerName';
import type { Faction, Seat } from '../model';
import { isSeatNoteEmpty, type SeatNote } from './useSeatNotes';
import './seat-notes.css';

export function SeatNoteDialog({ seat, note, actions, onPickRole, onRemoveRole, onToggleAlignment, onToggleStatus, onChangeText, onClear, onClose }: {
  seat: Seat;
  actions?: ReactNode;
  note: SeatNote | undefined;
  onPickRole(slotIndex: number): void;
  onRemoveRole(slotIndex: number): void;
  onToggleAlignment(alignment: Faction): void;
  onToggleStatus(status: 'drunk' | 'poisoned' | 'mad'): void;
  onChangeText(text: string): void;
  onClear(): void;
  onClose(): void;
}) {
  const { t } = useCopy();
  const roles = note?.roles ?? [];
  const slotCount = roles.length >= 1 ? 2 : 1;
  const empty = isSeatNoteEmpty(note);
  const known = extraRoleById(seat.publicRole);

  return <Modal title={`备注 · ${playerName(seat.number, seat.name)}`} onClose={onClose} period={known ? 'theme' : undefined}
    footer={<div className="seat-note-dialog__footer">
      <button type="button" className="button button--ghost" disabled={empty} onClick={onClear}>{t('清空备注')}</button>
      <button type="button" className="button button--primary" onClick={onClose}>{t('完成')}</button>
    </div>}>
    <div className="seat-note-dialog">
      {known ? <section className="extras-known" aria-label={t('公开角色')}>
        <Emblem role={known} /><div><strong>旅行者 · {known.name}</strong><p>{known.text}</p></div>
      </section> : <section className="seat-note-dialog__section" aria-label={t('推测角色')}>
        <div className="seat-note-dialog__slots">
          {Array.from({ length: slotCount }, (_, index) => {
            const roleId = roles[index];
            const role = roleById(roleId);
            return <div key={index} className="seat-note-dialog__slot">
              <button type="button" className={`seat-note-dialog__slot-trigger${roleId ? ' seat-note-dialog__slot-trigger--filled' : ''}`}
                onClick={() => onPickRole(index)} aria-label={role ? `更换候选角色 ${role.name}` : index === 0 ? '选择推测角色' : '添加第二候选角色'}>
                <CharacterToken roleId={roleId} />
                <span className="seat-note-dialog__slot-label">
                  {role ? <RoleName id={role.id} fallback={role.name} /> : index === 0 ? '点击选角色' : '添加候选'}
                </span>
              </button>
              {roleId && <button type="button" className="seat-note-dialog__slot-clear" aria-label={`移除候选角色 ${role?.name ?? roleId}`} onClick={() => onRemoveRole(index)}>
                <X size={12} aria-hidden="true" />
              </button>}
            </div>;
          })}
        </div>
      </section>}

      <section className="seat-note-dialog__section" aria-label={t('阵营与状态')}>
        <div className="seat-note-dialog__toggles">
          <div className="seat-note-dialog__group" role="group" aria-label={t('阵营倾向')}>
            <button type="button" className={`seat-note-pill seat-note-pill--good${note?.alignment === 'good' ? ' is-active' : ''}`} aria-pressed={note?.alignment === 'good'} onClick={() => onToggleAlignment('good')}>{t('善良')}</button>
            <button type="button" className={`seat-note-pill seat-note-pill--evil${note?.alignment === 'evil' ? ' is-active' : ''}`} aria-pressed={note?.alignment === 'evil'} onClick={() => onToggleAlignment('evil')}>{t('邪恶')}</button>
          </div>
          <div className="seat-note-dialog__group" role="group" aria-label={t('异常状态')}>
            <button type="button" className={`seat-note-pill seat-note-pill--status${note?.drunk ? ' is-active' : ''}`} aria-pressed={!!note?.drunk} onClick={() => onToggleStatus('drunk')}>{t('醉酒')}</button>
            <button type="button" className={`seat-note-pill seat-note-pill--status${note?.poisoned ? ' is-active' : ''}`} aria-pressed={!!note?.poisoned} onClick={() => onToggleStatus('poisoned')}>{t('中毒')}</button>
            <button type="button" className={`seat-note-pill seat-note-pill--status${note?.mad ? ' is-active' : ''}`} aria-pressed={!!note?.mad} onClick={() => onToggleStatus('mad')}>{t('疯狂')}</button>
          </div>
        </div>
      </section>

      <label className="seat-note-dialog__field">
        <span className="sr-only">{t('简短备注')}</span>
        <input type="text" maxLength={80} value={note?.text ?? ''} placeholder={t('记一句线索（仅自己可见）')} onChange={event => onChangeText(event.target.value)} />
      </label>
      {known && actions}
    </div>
  </Modal>;
}
