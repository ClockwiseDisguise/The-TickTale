import { useCopy } from '../../../shared/i18n';
import type { RoomTime } from '../roomTime';
import { playerName } from '../text/playerName';
import type { ReactNode } from 'react';
import { roleById } from '../../../shared/roles/catalog';
import { Modal } from '../../../shared/ui/Modal';
import { isStoryteller, remoteWriteBlocked, type NightAction, type RoomSnapshot } from '../model';
import { ActionCard } from '../night/ActionCard';
import { InformationCard } from '../night/NightInformation';
import type { SendCommand } from '../panels/types';
import { CharacterToken } from '../selection/SelectionTokens';
import type { BeginSelection } from '../selection/types';
import './public-declaration.css';

type Props = {
  snapshot: RoomSnapshot;
  declaration: NonNullable<RoomSnapshot['pendingDeclaration']>;
  result?: RoomSnapshot['declarationResult'];
  storytellerAction?: NightAction;
  send: SendCommand;
  begin: BeginSelection;
  now: RoomTime;
  onContinue(): void;
  interrupted?: boolean;
  picker?: ReactNode;
  abortControl?: ReactNode;
  error?: string;
};

export function PublicDeclarationDialog({ snapshot, declaration, result, storytellerAction, send, begin, now, onContinue, interrupted, picker, error, abortControl }: Props) {
  const { t } = useCopy();
  const seatName = (number: number) => playerName(number, snapshot.seats.find(seat => seat.number === number)?.name);
  const resolved = result?.actor === declaration.actor && result.intentId === declaration.intentId
    && result.target === declaration.target && result.ability === declaration.ability;
  const ended = resolved || interrupted;
  const deathSeat = result?.text.match(/^座位 (\d+) 死亡$/);
  const chosenSeat = result?.text.match(/^已公开选择座位 (\d+)$/);
  const resultText = deathSeat
    ? `${seatName(Number(deathSeat[1]))}死亡。`
    : chosenSeat
      ? `已公开选择${seatName(Number(chosenSeat[1]))}。`
      : result?.text;
  const host = isStoryteller(snapshot);
  const picking = host && Boolean(picker);
  const roleId = declaration.ability === 'moonchild' ? 'Moonchild' : 'Slayer';
  const roleName = roleById(roleId)?.name ?? (declaration.ability === 'moonchild' ? '月之子' : '猎手');
  return <Modal period="day" title={t('公开声明')} dismissible={false} onClose={() => {}}
    footer={ended && !picking ? <button type="button" className="button button--primary" onClick={onContinue}>{t('继续')}</button> : abortControl}>
    <div className="public-declaration">
      <div className="public-declaration__summary" hidden={picking && !ended}>
        <p>{t('玩家')} <strong>{seatName(declaration.actor)}</strong> 声明他是</p>
        <InformationCard label="声明的角色"><div className="information-card__item" role="listitem">
          <CharacterToken roleId={roleId} /><span className="information-card__label">{roleName}</span>
        </div></InformationCard>
        <p>{declaration.ability === 'moonchild' ? '公开选择' : '声明目标为'} <strong>{seatName(declaration.target)}</strong>。</p>
      </div>
      {resolved ? !chosenSeat && resultText && <p className="game-callout" role="status">{resultText}</p>
        : interrupted ? <p className="game-callout" role="status">本次声明已中断。</p>
        : host && storytellerAction ? <>
          <div>
            <ActionCard key={storytellerAction.id} action={storytellerAction} snapshot={snapshot} host send={send} begin={begin} now={now} />
          </div>
          {picking && <div className="public-declaration__picker game-box--selecting">{picker}</div>}
        </> : <p className="muted" role="status">{host ? '正在等待裁定结果…' : '正在等待说书人裁定…'}</p>}
      {snapshot.network.connection !== 'connected' && <p role="status">连接中断，正在重连。恢复后同步裁定结果。</p>}
      {(error || snapshot.network.error) && <p role="alert">{error || snapshot.network.error}</p>}
      {!ended && host && snapshot.storytellerControl?.mode === 'automated' && <button type="button" className="button button--secondary"
        disabled={remoteWriteBlocked(snapshot)} onClick={() => send({ type: 'control', yes: false })}>切换人工处理</button>}
    </div>
  </Modal>;
}
