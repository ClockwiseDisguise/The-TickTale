import { useState } from 'react';
import { ClaimCard } from './ClaimCard';
import { roleById } from '../../../shared/roles/catalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { Modal } from '../../../shared/ui/Modal';
import { type DayClaimCommand, type RoomSnapshot } from '../model';
import { VisitFields, type PrivateVisitKind } from './PrivateVisit';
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

export function PublicClaimModal({ snapshot, send, onClose, recording }: {
  snapshot: RoomSnapshot;
  send(command: DayClaimCommand): boolean;
  onClose(): void;
  recording?: { name: string; visits: PrivateVisitKind[]; busy: boolean; error: string };
}) {
  const privateOnly = !!recording?.visits.length;
  const roles = privateOnly ? [] : scriptPublicClaimRoles(snapshot);
  const [visitChoice, setVisit] = useState<PrivateVisitKind>();
  const visit = visitChoice && recording?.visits.includes(visitChoice) ? visitChoice : recording?.visits[0];
  const [selection, setSelectedRole] = useState<PublicClaimRoleId>();
  const selectedRole = selection && roles.includes(selection) ? selection
    : roles.find(role => !unavailableReason(snapshot, role, !!recording)) ?? roles[0];

  return <Modal period="day" title={recording ? `${recording.name} · ${visit ? '私访' : '公开声明'}` : '发表公开声明'}
    dismissible={!recording?.busy} onClose={onClose}>
    <div className={recording ? 'public-claim-modal live-claim' : 'public-claim-modal'}>
      <div className="public-claim-roles" role="tablist" hidden={!!recording && roles.length + recording.visits.length === 1}
        aria-label={privateOnly ? '选择私访角色' : '选择公开声明角色'}>
        {recording?.visits.map(kind => <button key={kind} type="button" role="tab" aria-selected={visit === kind}
          disabled={recording.busy} className={`public-claim-role${visit === kind ? ' is-active' : ''}`} onClick={() => setVisit(kind)}>
          <RoleIcon role={roleById(kind)} size={28} />
          <span className="public-claim-role__name">{roleById(kind)?.name}私访</span>
        </button>)}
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

      {visit && recording
        ? <VisitFields key={visit} snapshot={snapshot} recording={{ ...recording, onCancel: onClose }}
            kind={visit} available={!recording.busy} submitVisit={send} />
        : selectedRole && <ClaimCard entry="script" role={selectedRole} snapshot={snapshot}
            recording={recording && { ...recording, onCancel: onClose }} send={send} onClose={onClose} />}
    </div>
  </Modal>;
}
