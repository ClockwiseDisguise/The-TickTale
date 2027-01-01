import { useCopy } from '../../../shared/i18n';
import { useLive } from '../../single-player/live-storytelling/context';
import type { RoomTime } from '../roomTime';
import { Moon, Send } from 'lucide-react';
import { roleById } from '../../../shared/roles/catalog';
import type { NightAction, RoomSnapshot } from '../model';
import { ChoiceResultCard, InformationCard } from './NightInformation';
import { useActionSubmission } from './useActionDraft';
import type { BeginSelection } from '../selection/types';
import type { SendCommand } from '../panels/types';
import { PlayerSelection, RoleSelection } from '../selection/SelectionChoices';
import { ActionFrame, DeliveryLabel } from './ActionFrame';

export function PairInformationAction({ action, snapshot, host, begin, send, now }: { action: NightAction; snapshot: RoomSnapshot; host: boolean; begin: BeginSelection; send: SendCommand; now?: RoomTime }) {
  const { t } = useCopy();
  const live = useLive();
  const submission = useActionSubmission(action, snapshot);
  const blocked = submission.blocked || snapshot.paused;
  const choice = action.informationChoice;
  const role = roleById(action.roleId);
  const noneLabel = action.roleId === 'Librarian' ? '没有外来者在场' : action.roleId === 'Investigator' ? '没有爪牙在场' : '没有镇民在场';
  if (host && choice && submission.submitted) return <ActionFrame action={action} snapshot={snapshot} now={now} submitted className="pair-information-action">
    {choice.noneSelected ? <InformationCard label={live ? t('已确认信息') : '已提交信息'} description={noneLabel} /> :
      <ChoiceResultCard playerIds={choice.players.filter((id): id is string => id !== null)} roleIds={choice.roleId ? [choice.roleId] : []} seats={snapshot.seats} label={live ? t('已确认信息') : '已提交信息'} />}
  </ActionFrame>;
  const footer = host && action.stage === 'decision' && choice && <button className="button button--primary button--wide" data-selection-submit disabled={!choice.ready || blocked} onClick={() => submission.submit(() => send({ type: 'resolve', actionId: action.id }))}><Send size={16} /><DeliveryLabel /></button>;
  return <ActionFrame action={action} snapshot={snapshot} now={now} className="pair-information-action" footer={footer}>
    {host && action.stage === 'decision' ? <>
      {action.canAdjust && <p className="game-callout">{t('该玩家处于醉酒或中毒状态，请选择本次要告知他的信息。')}</p>}
      {choice ? <>
        <div className="information-tokens" aria-label={`${role?.name}信息选择`}>
          <div className="information-slot information-slot--pair">
            <PlayerSelection snapshot={snapshot} begin={begin} count={2} eligible={choice.eligiblePairs.flat()} allowedGroups={choice.eligiblePairs}
              selected={choice.players.filter((id): id is string => id !== null)} label={t('选择 2 名玩家')} decisionId={action.id} disabled={blocked || choice.noneSelected}
              onChange={ids => send({ type: 'selectInformation', actionId: action.id, key: 'players', ids })} />
            {choice.players.some(Boolean) && <button className="information-clear" disabled={blocked} aria-label={t('清除玩家选择')} onClick={() => send({ type: 'selectInformation', actionId: action.id, key: 'players', ids: [] })}>{t('清除')}</button>}
          </div>
          <div className="information-slot">
            <RoleSelection snapshot={snapshot} begin={begin} eligible={choice.eligibleRoles} selected={choice.roleId ? [choice.roleId] : []} label={choice.roleId ? `选择角色，当前：${roleById(choice.roleId)?.name}` : t('选择角色')} title={`选择告知${role?.name}的角色`} decisionId={action.id} disabled={blocked || choice.noneSelected} onChange={ids => send({ type: 'selectInformation', actionId: action.id, key: 'role', id: ids[0] })} />
            {choice.roleId && <button className="information-clear" disabled={blocked} aria-label={t('清除角色')} onClick={() => send({ type: 'selectInformation', actionId: action.id, key: 'role', id: '' })}>{t('清除')}</button>}
          </div>
        </div>
        {choice.allowNone && <button className="button button--secondary night-empty-option" disabled={blocked} aria-pressed={!!choice.noneSelected} onClick={() => send({ type: 'selectInformation', actionId: action.id, key: 'none', yes: !choice.noneSelected })}>{noneLabel}</button>}
      </> : <p role="status" className="muted">{t('正在加载可选项…')}</p>}
    </> : <div className="action-shell__waiting"><span className="action-shell__orb" aria-hidden="true"><Moon size={22} /></span><p role="status">{t('等待夜晚推进…')}</p></div>}
  </ActionFrame>;
}
