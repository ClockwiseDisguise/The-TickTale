import { useCopy } from '../../../shared/i18n';
import { useLive } from '../../single-player/live-storytelling/context';
import type { RoomTime } from '../roomTime';
import type { NightAction, RoomSnapshot } from '../model';
import type { SendCommand } from '../panels/types';
import type { BeginSelection } from '../selection/types';
import { RoleSelection } from '../selection/SelectionChoices';
import { ActionFrame, DeliveryLabel } from '../night/ActionFrame';
import { ChoiceResultCard } from '../night/NightInformation';
import { useActionDraft } from '../night/useActionDraft';

/** A bounded role list avoids enumerating every possible subset on the server. */
export function RoleListInformationAction({ action, snapshot, begin, send, now }: {
  action: NightAction; snapshot: RoomSnapshot; begin: BeginSelection; send: SendCommand; now: RoomTime;
}) {
  const { t } = useCopy();
  const live = useLive();
  const form = action.decision!.roleListInformation!;
  const fangshi = form.value.type === 'fangshiRoles';
  const draft = useActionDraft(action, snapshot, form.allowedRoleIds, [], form.maxCount);
  const valid = draft.hasChoice && draft.picks.length >= form.minCount && draft.picks.length <= form.maxCount;
  return <ActionFrame action={action} snapshot={snapshot} now={now} submitted={!!draft.submittedPicks} contentMode="editor"
    footer={<button className="button button--primary" data-selection-submit disabled={draft.blocked || !valid}
      onClick={() => draft.submit(() => send({type:'answer',actionId:action.id,answer:{type:form.value.type,roles:draft.picks}}))}><DeliveryLabel /></button>}>
    {draft.submittedPicks ? <ChoiceResultCard playerIds={[]} roleIds={draft.submittedPicks} seats={snapshot.seats} label={live ? '待告知的信息' : '待发送的信息'} /> : <>
      <RoleSelection snapshot={snapshot} begin={begin} eligible={form.allowedRoleIds} selected={draft.picks} count={Math.min(form.maxCount, form.allowedRoleIds.length)} min={form.minCount}
        decisionId={action.id} label={fangshi ? '选择告知方士的角色' : t('选择告知的外来者角色')} disabled={draft.blocked} onChange={draft.choose} onCancel={draft.restore} />
      {form.minCount === 0 && <button className="button button--secondary" disabled={draft.blocked} aria-pressed={draft.hasChoice && !draft.picks.length} onClick={() => draft.choose([])}>{draft.picks.length ? t('清空告知角色') : t('不告知任何外来者角色')}</button>}
    </>}
    {!fangshi && !draft.picks.length && <p role="status">{draft.hasChoice ? t('本次不告知任何外来者角色。') : t('请选择要告知的外来者角色，或明确选择不告知任何角色。')}</p>}
  </ActionFrame>;
}
