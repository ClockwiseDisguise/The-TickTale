import { useCopy } from '../../../shared/i18n';
import type { ReactNode } from 'react';
import type { NightAction, RoomSnapshot } from '../model';
import { useLive } from '../../single-player/live-storytelling/context';
import { ShowInformation } from '../../single-player/live-storytelling/ShowInformation';
import { messageKey } from '../actions/storytellerTimeline';
import { RoleSelection } from '../selection/SelectionChoices';
import { ChoiceResultCard } from './NightInformation';
import { journalRoleName } from '../journal/journalRendering';
import { useActionDraft } from './useActionDraft';
import { ActionFrame } from './ActionFrame';
import type { SelectionActionProps } from './SelectionAction';

type RowsProps = { action: NightAction; snapshot: RoomSnapshot; picker?: ReactNode };

export function OutsiderRows({ action, snapshot, picker }: RowsProps) {
  const { t } = useCopy();
  const live = useLive();
  const rows = action.outsiderChanges;
  if (!rows?.length) return <p role="status">{t('本次没有人变为外来者。')}</p>;
  return <div className="choice-rows" aria-label={t('男爵换角')}>{rows.map(({ target, role, receipt }, index) => {
    const seat = snapshot.seats.find(player => player.id === target);
    const current = picker && action.choiceIndex === index + 1;
    const change = seat && action.actionId && snapshot.journal.find(entry => entry.actionId === action.actionId
      && entry.event.type === 'identity.changed' && entry.event.seat === seat.number)?.event;
    const before = change && change.type === 'identity.changed' ? journalRoleName(change.before) : undefined;
    return <div key={target}>
      <div className="information-plan__slot-row">
        <ChoiceResultCard playerIds={[target]} playerLabels={before ? [before] : undefined}
          roleIds={role ? [role] : []} seats={snapshot.seats} />
        {current ? picker : !role && <span>{picker ? '稍后指定' : '未换角'}</span>}
      </div>
      {receipt?.content?.type === 'information' && seat && (live
        ? <ShowInformation seat={seat.number} phaseKey={receipt.phaseKey} messageKey={messageKey(receipt.content.message)} />
        : <span>{t('新身份已送达')}</span>)}
    </div>;
  })}</div>;
}

export function OutsiderRoleAction({ action, snapshot, now, begin, send }: SelectionActionProps) {
  const { t } = useCopy();
  const fixed = action.eligibleRoles.length === 1;
  const draft = useActionDraft(action, snapshot, action.eligibleRoles, fixed ? action.eligibleRoles : [], 1);
  return <ActionFrame action={action} snapshot={snapshot} now={now} description={action.decision?.prompt}
    submitted={!!draft.submittedPicks} footer={<button type="button" className="button button--primary button--wide"
      data-selection-submit disabled={draft.blocked || draft.picks.length !== 1}
      onClick={() => draft.submit(() => send({ type: 'submitAction', actionId: action.id, roleIds: draft.picks }))}>{t('确认换角')}</button>}>
    <OutsiderRows snapshot={snapshot} action={action} picker={<RoleSelection snapshot={snapshot} begin={begin}
      label={t('选择外来者')} eligible={action.eligibleRoles} decisionId={action.id} selected={draft.picks}
      disabled={fixed || draft.blocked} onChange={draft.choose} onCancel={draft.restore} />} />
  </ActionFrame>;
}
