import { useCopy } from '../../../shared/i18n';
import { useState } from 'react';
import { ClaimCard } from './ClaimCard';
import { roleById } from '../../../shared/roles/catalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { Modal } from '../../../shared/ui/Modal';
import { SelectionJournalButton } from '../journal/SelectionJournal';
import { type DayClaimCommand, type RoomSnapshot } from '../model';
import type { DayRecording } from './DayForm';
import { CLAIM_META, PUBLIC_CLAIM_ROLE_IDS, alchemistOptions, unavailableReason, usedToday, type PublicClaimRoleId } from './declarations';

export { PUBLIC_CLAIM_ROLE_IDS, type PublicClaimRoleId } from './declarations';

export function scriptPublicClaimRoles(snapshot: RoomSnapshot): PublicClaimRoleId[] {
  const scriptRoles = snapshot.script?.roles ?? [];
  return PUBLIC_CLAIM_ROLE_IDS.filter(roleId => roleId === 'Alchemist' || roleId === 'Magician' ? alchemistOptions(snapshot, roleId).length > 0 : scriptRoles.includes(roleId));
}

export function canOpenPublicClaim(snapshot: RoomSnapshot): boolean {
  return snapshot.viewer === 'player'
    && snapshot.phase === 'day'
    && snapshot.seats.some(seat => seat.id === snapshot.selfSeatId && !!seat.playerId)
    && scriptPublicClaimRoles(snapshot).length > 0;
}

type ClaimFormProps = {
  snapshot: RoomSnapshot;
  send(command: DayClaimCommand): boolean;
  onClose(): void;
  recording?: DayRecording;
};

export function PublicClaimModal(props: ClaimFormProps) {
  const { t } = useCopy();
  const { recording, onClose } = props;
  return <Modal period="day" title={recording ? `${recording.name} · 公开声明` : t('发表公开声明')}
    headingAction={recording && <SelectionJournalButton textOnly title={`${recording.name} · 公开声明`} />}
    dismissible={!recording?.busy} onClose={onClose}>
    <PublicClaimForm {...props} />
  </Modal>;
}

export function PublicClaimForm({ snapshot, send, onClose, recording, roles = scriptPublicClaimRoles(snapshot) }:
  ClaimFormProps & { roles?: PublicClaimRoleId[] }) {
  const { t } = useCopy();
  const [selection, setSelectedRole] = useState<PublicClaimRoleId>();
  const selectedRole = selection && roles.includes(selection) ? selection
    : roles.find(role => !unavailableReason(snapshot, role, !!recording)) ?? roles[0];

  return (
    <div className="public-claim-modal">
      <div className="public-claim-roles" role="tablist" hidden={!!recording && roles.length === 1}
        aria-label={t('选择公开声明角色')}>
        {roles.map(roleId => {
          const role = roleById(roleId);
          const active = roleId === selectedRole;
          const used = usedToday(snapshot, roleId);
          const blocked = !!unavailableReason(snapshot, roleId, !!recording);
          return <button key={roleId} type="button" role="tab" aria-selected={active}
            className={`public-claim-role${active ? ' is-active' : ''}${blocked ? ' is-unavailable' : ''}`}
            disabled={recording?.busy} onClick={() => setSelectedRole(roleId)}>
            <RoleIcon role={role} size={28} />
            <span className="public-claim-role__name">{role?.name ?? CLAIM_META[roleId].title}</span>
            {used && <span className="public-claim-role__tag">已用</span>}
          </button>;
        })}
      </div>

      {selectedRole && <ClaimCard entry="script" role={selectedRole} snapshot={snapshot}
        recording={recording && { ...recording, onCancel: onClose }} send={send} onClose={onClose} />}
    </div>
  );
}
