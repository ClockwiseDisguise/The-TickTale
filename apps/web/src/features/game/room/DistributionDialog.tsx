import { useCopy } from '../../../shared/i18n';
import { Modal } from '../../../shared/ui/Modal';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { roomRoleById } from '../../../shared/roles/roomCatalog';
import { RoleName } from '../text/GameText';
import { AllocationCounts, SetupIssues, readyToDistribute } from '../preparation/SetupFeedback';
import { remoteWriteBlocked, type StorytellerSnapshot } from '../model';
import type { AiConfigIssue } from '../preparation/SetupControls';

export function DistributionDialog({ snapshot, live, aiConfigIssue, onClose, onConfigureAi, onDistribute }: {
  snapshot: StorytellerSnapshot;
  live: boolean;
  aiConfigIssue?: AiConfigIssue;
  onClose(): void;
  onConfigureAi(issue: AiConfigIssue): void;
  onDistribute(): void;
}) {
  const { t } = useCopy();
  const ready = readyToDistribute(snapshot);
  return <Modal title={t('确认分发角色')} onClose={onClose} footer={<>
    <button className="button button--secondary" onClick={onClose}>{t('返回修改')}</button>
    <button className="button button--primary" disabled={remoteWriteBlocked(snapshot) || !ready}
      onClick={() => {
        if (!ready) return;
        if (snapshot.roomMembers.some(member => member.aiControlled) && aiConfigIssue) { onConfigureAi(aiConfigIssue); return; }
        onDistribute();
      }}>{t('确认分发')}</button>
  </>}>
    <p>{live ? '请核对座次和角色，确认后座次将锁定。分发后可点圆桌上的座位，逐一展示身份。' : '请核对角色配置。分发后座位将锁定，玩家仅会收到各自视角下的身份。'}</p>
    <AllocationCounts snapshot={snapshot} />
    <SetupIssues snapshot={snapshot} />
    {!ready && <p className="form-error" role="status">房间准备状态已变化，请返回修改后重新核对。</p>}
    <div className="distribution-review">
      {snapshot.seats.map(seat => {
        const secret = snapshot.secretSeats.find(item => item.id === seat.id);
        const role = roomRoleById(secret?.presetRole ?? seat.publicRole);
        return <div key={seat.id}>
          <span>{seat.number}号</span><strong>{seat.name}</strong><RoleIcon role={role} size={32} />
          <span>{role ? <RoleName id={role.id} /> : t('未分配')}{secret?.presetPerceivedRole && <small className="drunk-perception">{role?.id === 'Alchemist' ? '能力' : '认知'}：<RoleName id={secret.presetPerceivedRole} /></small>}</span>
        </div>;
      })}
    </div>
  </Modal>;
}
