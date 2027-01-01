import { useCopy } from '../../../shared/i18n';
import { useDeadlinePassed, type RoomTime } from '../roomTime';
import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react';
import { Modal } from '../../../shared/ui/Modal';
import { SelectionJournalButton } from '../journal/SelectionJournal';
import { RoundOptions } from '../night/RoundOptions';
import type { DecisionDto } from '@ticktale/protocol';
import type { NightAction, RoomSnapshot } from '../model';
import { isStoryteller, remoteWriteBlocked } from '../model';
import type { SendCommand } from './types';
import type { BeginSelection } from '../selection/types';
import { RoleSelection } from '../selection/SelectionChoices';
import { playerName } from '../text/playerName';
import { ActionFrame } from '../night/ActionFrame';
import { useActionSubmission } from '../night/useActionDraft';
import { BookOpen } from 'lucide-react';
import { GameText } from '../text/GameText';
import { informationOverrideNote } from '../actions/informationEffects';

export function GrimoireControls({ snapshot, send, now }: { snapshot: RoomSnapshot; send: SendCommand; now: RoomTime }) {
  const { t } = useCopy();
  const display = snapshot.grimoire;
  const timedOut = useDeadlinePassed(now, display?.deadline);
  if (!display) return null;
  const host = isStoryteller(snapshot), blocked = remoteWriteBlocked(snapshot);
  const command = (type: 'grimoireOpen' | 'grimoireClose' | 'grimoireFinish' | 'grimoireWait') => send({ type, id: display.id });
  return <section className="game-section game-stack" aria-label={t('魔典展示')}>
    <h3>{host ? `${playerName(display.actorSeat, snapshot.seats.find(seat => seat.number === display.actorSeat)?.name)} · 魔典展示` : t('查看魔典')}</h3>
    <p role="status">{display.state === 'awaiting' ? '等待说书人确认' : host ? '等待玩家查看完毕' : '说书人已准备好魔典'}</p>
    {!host && <button className="button button--primary" disabled={blocked || display.state === 'awaiting'} onClick={() => command(display.state === 'viewing' ? 'grimoireClose' : 'grimoireOpen')}>{display.state === 'viewing' ? '收起' : t('查看魔典')}</button>}
    {display.id && <button className="button button--secondary" disabled={blocked} onClick={() => command('grimoireFinish')}>{host ? t('结束展示') : t('查看完毕')}</button>}
    {host && display.id && <><p className="muted">{timedOut ? '等待已超时，请继续等待或结束展示。' : '玩家未看完前不会推进下一行动。'}</p><button className="button button--secondary" disabled={blocked} onClick={() => command('grimoireWait')}>{t('继续等待')}</button></>}
  </section>;
}

type DisplayPlayers = NonNullable<DecisionDto['grimoire']>['players'];
export type GrimoirePreview = {
  decisionId: string;
  players: DisplayPlayers;
  open(seat: number): void;
};
export const GrimoireEditor = createContext<{
  preview(value: GrimoirePreview | undefined): void;
  showTable(): void;
} | null>(null);

/** One decision-local draft, discarded when the approval card unmounts. */
export function GrimoirePreparation({ decision, snapshot, send, begin, action, now }: { decision: DecisionDto; snapshot: RoomSnapshot; send: SendCommand; begin: BeginSelection; action?: NightAction; now?: RoomTime }) {
  const { t } = useCopy();
  const form = decision.grimoire!;
  const current: NightAction = action ?? {id:decision.id,actorId:String(decision.actorSeat ?? ''),roleId:snapshot.roles.find(role=>role.id===decision.roleId)?.icon ?? '',mode:'M3',stage:'decision',status:'active',decision,targets:[],roleTargets:[],targetCount:0,roleCount:0,eligiblePlayers:[],eligibleRoles:[]};
  const [players, setPlayers] = useState(() => form.players.map(row => ({ ...row })));
  const [showBluffs, setShowBluffs] = useState(false);
  const reference = decision.reference;
  const hiddenTokens = reference && typeof reference === 'object' && !Array.isArray(reference)
    && Array.isArray(reference.hiddenTokenSeats) ? reference.hiddenTokenSeats : [];
  const maskedSeats = form.players.filter(row => hiddenTokens.includes(row.seat)).map(row => row.seat);
  const submission = useActionSubmission(current,snapshot);
  const blocked = submission.blocked || !decision.canAnswer;
  const board = useContext(GrimoireEditor);
  const preview = board?.preview;
  const [editing, open] = useState<number>();
  const tableButton = useRef<HTMLButtonElement>(null);
  const [selecting, setSelecting] = useState(false);
  const row = players.find(player => player.seat === editing);
  // Let the table render the local draft only while this exact card is mounted.
  const mask = maskedSeats.join(',');
  useLayoutEffect(() => {
    if (!form.editable || !preview || blocked) return;
    const hidden = new Set(mask.split(',').map(Number));
    preview({ decisionId: decision.id, open, players: players.map(p => hidden.has(p.seat)
      ? { ...p, role: null, perceivedRole: null, alignment: null } : p) });
    return () => preview(undefined);
  }, [preview, form.editable, mask, players, decision.id, blocked]);
  const chooseRole: BeginSelection = request => {
    setSelecting(true);
    // The modal unmounts while picking. Keep the selection attached to its live action.
    begin({ ...request, trigger: tableButton.current ?? request.trigger, finishOnPick: true,
      complete(ids) { if (ids.length) request.complete(ids); setSelecting(false); },
      cancel() { request.cancel?.(); setSelecting(false); },
    });
  };
  const validRoles = players.every(row => row.role !== null && form.roles.includes(row.role) &&
    (form.perceptionRoles?.[row.role] !== undefined ? row.perceivedRole !== null && form.perceptionRoles![row.role]!.includes(row.perceivedRole) : row.perceivedRole === null));
  const edit = (seat: number, patch: Partial<typeof players[number]>) => setPlayers(rows => rows.map(row => row.seat === seat ? { ...row, ...patch } : row));
  const viewer = isStoryteller(snapshot) ? snapshot.secretSeats.find(seat => seat.id === current.actorId) : undefined;
  const condition = viewer?.drunk && viewer.poisoned ? '玩家既醉酒又中毒' : viewer?.drunk ? '玩家醉酒' : viewer?.poisoned ? '玩家中毒' : '本次查看能力受到干扰';
  return <ActionFrame action={current} snapshot={snapshot} now={now} submitted={submission.submitted} contentMode="standard"
    specialEffects={form.editable || maskedSeats.length ? <ul className="action-shell__effect-list">
      {form.editable && <li>{informationOverrideNote(reference, decision.type) ?? `${condition}，可以修改展示内容。`}</li>}
      {!!maskedSeats.length && <li>玩家看不到{maskedSeats.map(seat => `${seat}号`).join('、')}的角色、认知角色和阵营。</li>}
    </ul> : undefined}
    footer={<button className="button button--primary" data-selection-submit disabled={blocked || (form.editable && !validRoles)}
      onClick={() => submission.submit(() => send({ type: 'answer', actionId: decision.id, answer: {
        confirmed: true, ...(form.editable ? { players } : form.canShowBluffs && showBluffs ? { showBluffs } : {}),
      } }))}>{t('确认行动')}</button>}>
    <div className="action-shell__waiting">
      <span className="action-shell__orb" aria-hidden="true"><BookOpen size={22} /></span>
      {form.editable ? board
        ? <button ref={tableButton} type="button" className="button button--secondary" disabled={blocked} onClick={board.showTable}>{t('在圆桌上编辑展示魔典')}</button>
        : <div className="button-row">{players.map(p => <button key={p.seat} type="button" onClick={() => open(p.seat)}>{t('编辑')}{p.seat}号</button>)}</div>
        : <p><GameText text={`将向 ${playerName(decision.actorSeat ?? 0,snapshot.seats.find(seat=>seat.number===decision.actorSeat)?.name)} 展示魔典`} seats={snapshot.seats} /></p>}
    </div>
    {form.canShowBluffs && !form.editable && <label className="checkbox-row grimoire-bluffs">
      <input type="checkbox" checked={showBluffs} disabled={blocked} onChange={event => setShowBluffs(event.target.checked)} />
      {t('同时展示恶魔伪装')}
    </label>}
    {form.editable && row && !selecting && !blocked && <Modal period="night" title={`展示魔典 · ${row.seat}号`} onClose={() => open(undefined)}
      headingAction={<SelectionJournalButton title={`展示魔典 · ${row.seat}号`} />}
      footer={<div className="seat-note-dialog__footer">
        <button type="button" className="button button--ghost" onClick={() => edit(row.seat, form.players.find(p => p.seat === row.seat)!)}>{t('恢复原样')}</button>
        <button type="button" className="button button--primary" onClick={() => open(undefined)}>{t('完成')}</button>
      </div>}>
      <div className="seat-note-dialog">
        {maskedSeats.includes(row.seat) ? <p>{t('角色和阵营已遮挡')}</p> : <>
          <div className="information-tokens grimoire-role-choices">
            <RoleSelection snapshot={snapshot} begin={chooseRole} eligible={form.roles} selected={row.role ? [row.role] : []} label={`${row.seat}号角色`} decisionId={current.id} roleField="role" disabled={blocked || !form.editable}
              onCancel={() => edit(row.seat, { role: row.role, perceivedRole: row.perceivedRole })}
              onChange={ids => edit(row.seat, { role: ids[0] ?? '', perceivedRole: form.perceptionRoles?.[ids[0] ?? ''] ? form.perceptionRoles[ids[0] ?? '']![0] ?? null : null })} />
            {row.role !== null && form.perceptionRoles?.[row.role] !== undefined && <RoleSelection snapshot={snapshot} begin={chooseRole} eligible={form.perceptionRoles?.[row.role] ?? []} selected={row.perceivedRole ? [row.perceivedRole] : []} label={`${row.seat}号认知角色`} decisionId={current.id} roleField="perceivedRole" disabled={blocked || !form.editable}
              onCancel={() => edit(row.seat, { perceivedRole: row.perceivedRole })}
              onChange={ids => edit(row.seat, { perceivedRole: ids[0] ?? null })} />}
          </div>
          <RoundOptions label={`${row.seat}号阵营`} options={[{ id:'good', label:t('善良'), alignment:'good' }, { id:'evil', label:t('邪恶'), alignment:'evil' }]}
            selected={row.alignment ?? undefined} onChange={id => edit(row.seat, { alignment: id === 'good' ? 'good' : 'evil' })} />
        </>}
        <div className="seat-note-dialog__toggles">{(['alive', 'drunk', 'poisoned', 'deadVoteAvailable'] as const).map(key => {
          const label = {alive:'存活',drunk:'醉酒',poisoned:'中毒',deadVoteAvailable:'死亡票可用'}[key];
          return <button key={key} type="button" className={`seat-note-pill seat-note-pill--status${row[key] ? ' is-active' : ''}`}
            aria-label={`${row.seat}号${label}`} aria-pressed={row[key]} onClick={() => edit(row.seat, { [key]: !row[key] })}>{label}</button>;
        })}</div>
      </div>
    </Modal>}
  </ActionFrame>;
}

/** Reuses seat rendering, without ever changing viewer identity or write authority. */
export function grimoireTable(snapshot: RoomSnapshot, preview?: GrimoirePreview): RoomSnapshot {
  if (snapshot.network.connection !== 'connected') return snapshot;
  if (preview && isStoryteller(snapshot)) {
    const decision = snapshot.queue.find(action => action.decision?.id === preview.decisionId)?.decision;
    if (decision?.canAnswer && decision.actorSeat && decision.grimoire?.editable) {
      snapshot = { ...snapshot, grimoire: { state: 'viewing', actorSeat: decision.actorSeat, players: preview.players } };
    }
  }
  const rows = snapshot.grimoire?.players;
  if (!rows || snapshot.grimoire?.state !== 'viewing') return snapshot;
  return { ...snapshot, seats: snapshot.seats.map(seat => {
    const row = rows.find(player => player.seat === seat.number);
    return row ? { ...seat, alive: row.alive, revealedRole: row.role === null ? undefined : snapshot.roles.find(role => role.id === row.role)?.icon ?? row.role,
      perceivedReveal: row.role !== null && row.perceivedRole ? snapshot.roles.find(role => role.id === row.perceivedRole)?.icon ?? row.perceivedRole : undefined,
      revealedFaction: row.role === null ? undefined : row.alignment ?? undefined, deadVoteUsed: !row.alive && row.deadVoteAvailable === false } : seat;
  }) };
}
