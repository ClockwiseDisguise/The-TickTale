import { useEffect, useMemo, useState } from 'react';
import { Check, Megaphone } from 'lucide-react';
import { AlsaahirFields, JugglerFields, useGuesses } from './GuessFields';
import { roleById } from '../../../shared/roles/catalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { Modal } from '../../../shared/ui/Modal';
import { LiveSeatButton } from '../../single-player/live-storytelling/LiveSeatButton';
import { remoteWriteBlocked, type DayClaimCommand, type RoomSnapshot } from '../model';
import { CharacterToken } from '../selection/SelectionTokens';
import { VisitFields, type PrivateVisitKind } from './PrivateVisit';
import { CLAIM_META, PUBLIC_CLAIM_ROLE_IDS, alchemistCommand, alchemistOptions, jugglerProgress, jugglerRemaining, performanceInvitation, unavailableReason, usedToday, type PublicClaimRoleId } from './declarations';

export { PUBLIC_CLAIM_ROLE_IDS, type PublicClaimRoleId } from './declarations';

export function scriptPublicClaimRoles(snapshot: RoomSnapshot): PublicClaimRoleId[] {
  const scriptRoles = snapshot.script?.roles ?? [];
  return PUBLIC_CLAIM_ROLE_IDS.filter(roleId => roleId === 'Alchemist' || roleId === 'Magician' ? alchemistOptions(snapshot, roleId).length > 0 : scriptRoles.includes(roleId));
}

export function canOpenPublicClaim(snapshot: RoomSnapshot): boolean {
  return snapshot.viewer === 'player'
    && snapshot.phase === 'day'
    && !!snapshot.selfSeatId
    && scriptPublicClaimRoles(snapshot).length > 0;
}

export function PublicClaimModal({ snapshot, send, onClose, recording }: {
  snapshot: RoomSnapshot;
  send(command: DayClaimCommand): boolean;
  onClose(): void;
  recording?: { name: string; visits: PrivateVisitKind[]; busy: boolean; error: string };
}) {
  const privateOnly = !!recording?.visits.length;
  const roles = useMemo(() => privateOnly ? [] : scriptPublicClaimRoles(snapshot), [privateOnly, snapshot]);
  const [visit, setVisit] = useState<PrivateVisitKind | undefined>(() =>
    roles.some(role => !unavailableReason(snapshot, role, !!recording)) ? undefined : recording?.visits[0]);
  const visiting = visit && recording?.visits.includes(visit);
  const [selectedRole, setSelectedRole] = useState<PublicClaimRoleId>(() => (
    roles.find(roleId => !unavailableReason(snapshot, roleId, !!recording)) ?? roles[0] ?? 'Slayer'
  ));
  const [target, setTarget] = useState('');
  const [formulaTag, setFormulaTag] = useState('');
  const formulas = alchemistOptions(snapshot, selectedRole ?? 'Alchemist');
  const formula = formulas.find(item => item.tag === formulaTag) ?? formulas[0];
  const [statement, setStatement] = useState('');
  const [declaredRole, setDeclaredRole] = useState('');

  useEffect(() => {
    if (roles.length > 0 && !roles.includes(selectedRole)) {
      setSelectedRole(roles[0]!);
    }
  }, [roles, selectedRole]);

  const seats = useMemo(() => snapshot.seats.filter(seat => seat.playerId), [snapshot.seats]);
  const livingOnly = selectedRole === 'Moonchild' || selectedRole === 'Klutz' || selectedRole === 'Alchemist' || selectedRole === 'Magician';
  const singleTarget = livingOnly || selectedRole === 'Slayer' || selectedRole === 'Psychopath' || selectedRole === 'Damsel';
  const eligibleSeatIds = useMemo(
    () => new Set(seats.filter(seat => !livingOnly || seat.alive).map(seat => seat.id)),
    [seats, livingOnly],
  );

  useEffect(() => {
    if (target && !eligibleSeatIds.has(target)) setTarget('');
  }, [target, eligibleSeatIds]);

  const roleCatalog = roleById(selectedRole);
  const meta = CLAIM_META[selectedRole];
  const reason = recording?.busy ? '正在记录…' : snapshot.paused ? '对局暂停中，请稍等。'
    : remoteWriteBlocked(snapshot) ? '请等连接恢复后再试。'
    : snapshot.pendingDeclaration || snapshot.pendingDeclarationReview ? '请等上一条声明结束。'
    : unavailableReason(snapshot, selectedRole, !!recording);
  const jugglerLimit = jugglerRemaining(snapshot);
  const draft = useGuesses(snapshot, jugglerLimit);
  const { complete: jugglerGuesses, teams: teamGuesses } = draft;

  function selectRole(roleId: PublicClaimRoleId) {
    setVisit(undefined);
    setSelectedRole(roleId);
    setTarget('');
  }

  let canSubmit = false;
  if (!reason) {
    if (singleTarget) {
      canSubmit = !!target && eligibleSeatIds.has(target);
    } else if (selectedRole === 'Gossip') {
      canSubmit = statement.trim().length > 0;
    } else if (selectedRole === 'Yishi') {
      canSubmit = !!snapshot.script?.roles.includes(declaredRole);
    } else if (selectedRole === 'Juggler') {
      canSubmit = draft.ready;
    } else if (selectedRole === 'Alsaahir') {
      canSubmit = draft.teamsReady;
    } else if (selectedRole === 'Goblin' || selectedRole === 'Cultleader' || selectedRole === 'Geling') {
      canSubmit = true;
    }
  }

  function handleSubmit() {
    if (!canSubmit) return;
    const intentId = crypto.randomUUID();
    let accepted = false;
    switch (selectedRole) {
      case 'Magician':
      case 'Alchemist': {
        const command = alchemistCommand(snapshot, formula?.tag, target, intentId);
        if (command) accepted = send(command);
        break;
      }
      case 'Slayer':
        accepted = send({ type: 'slayerClaim', id: target, intentId });
        break;
      case 'Moonchild':
        accepted = send({ type: 'moonchildClaim', id: target, intentId });
        break;
      case 'Klutz':
        accepted = send({ type: 'klutzClaim', id: target, intentId });
        break;
      case 'Gossip':
        accepted = send({ type: 'publicClaim', text: statement.trim(), intentId });
        break;
      case 'Yishi':
        accepted = send({ type: 'customClaim', key: 'yishi', text: declaredRole, intentId });
        break;
      case 'Geling':
        accepted = send({ type: 'customClaim', key: 'geling', text: performanceInvitation, intentId });
        break;
      case 'Juggler':
        accepted = send({
          type: 'jugglerClaim',
          ids: jugglerGuesses.map(g => g.id),
          roleIds: jugglerGuesses.map(g => g.roleId),
          intentId,
        });
        break;
      case 'Goblin':
        accepted = send({ type: 'customClaim', key: 'goblin', text: '哥布林', intentId });
        break;
      case 'Alsaahir':
        accepted = send({ type: 'alsaahirClaim', teamGuesses, intentId });
        break;
      case 'Psychopath':
        accepted = send({ type: 'customClaim', key: 'psychopath', text: target, intentId });
        break;
      case 'Cultleader':
        accepted = send({ type: 'customClaim', key: 'cultleader', text: '请加入我的教派。', intentId });
        break;
      case 'Damsel':
        accepted = send({ type: 'damselGuess', id: target, intentId });
        break;
    }
    if (accepted) onClose();
  }

  const label = recording ? '记录声明' : meta.submitLabel;
  const submitText = selectedRole === 'Juggler'
    ? `${label}（${jugglerGuesses.length}/${jugglerLimit}）`
    : selectedRole === 'Alsaahir'
      ? `${label}（${teamGuesses.length}人）`
      : label;

  return <Modal period="day" title={recording ? `${recording.name} · ${visiting ? '私访' : '公开声明'}` : '发表公开声明'}
    dismissible={!recording?.busy} onClose={onClose} footer={!visiting && <>
    <button type="button" className="button button--secondary" disabled={recording?.busy} onClick={onClose}>取消</button>
    <button type="button" className="button button--primary" disabled={!canSubmit} onClick={handleSubmit}>
      <Megaphone size={15} aria-hidden="true" />{submitText}
    </button>
  </>}>
    <div className={recording ? 'public-claim-modal live-claim' : 'public-claim-modal'}>
      {recording?.error && <p role="alert">{recording.error}</p>}
      <div className="public-claim-roles" role="tablist" hidden={!!recording && roles.length + recording.visits.length === 1}
        aria-label={privateOnly ? '选择私访角色' : '选择公开声明角色'}>
        {recording?.visits.map(kind => <button key={kind} type="button" role="tab" aria-selected={visit === kind}
          disabled={recording.busy} className={`public-claim-role${visit === kind ? ' is-active' : ''}`} onClick={() => setVisit(kind)}>
          <RoleIcon role={roleById(kind)} size={28} />
          <span className="public-claim-role__name">{roleById(kind)?.name}私访</span>
        </button>)}
        {roles.map(roleId => {
          const role = roleById(roleId);
          const active = !visiting && roleId === selectedRole;
          const used = usedToday(snapshot, roleId);
          const blocked = !!unavailableReason(snapshot, roleId, !!recording);
          return <button key={roleId} type="button" role="tab" aria-selected={active}
            className={`public-claim-role${active ? ' is-active' : ''}${blocked ? ' is-unavailable' : ''}`}
            disabled={recording?.busy} onClick={() => selectRole(roleId)}>
            <RoleIcon role={role} size={28} />
            <span className="public-claim-role__name">{role?.name ?? CLAIM_META[roleId].title}</span>
            {used && <span className="public-claim-role__tag">已用</span>}
          </button>;
        })}
      </div>

      {visiting && visit && <VisitFields key={visit} snapshot={snapshot} recording={{ onCancel: onClose }} kind={visit}
        available={!recording?.busy} submitVisit={send} />}
      {!visiting && <section className="public-claim-card" aria-label={meta.title}>
        <header className="public-claim-card__head">
          <RoleIcon role={roleCatalog} size={46} />
          <div className="public-claim-card__title">
            <div className="public-claim-card__heading">
              <h3>{roleCatalog?.name ?? meta.title}</h3>
              <span className="public-claim-card__timing">{recording && 'recordingTiming' in meta ? meta.recordingTiming : meta.timing}</span>
            </div>
            <p className="public-claim-card__desc">{selectedRole === 'Juggler' ? jugglerProgress(jugglerLimit, jugglerGuesses.length, !!recording) : (recording ? meta.recordingPrompt : meta.prompt).replace('{n}', String(jugglerLimit)).replace('{role}', formula?.name ?? '')}</p>
          </div>
        </header>

        <div className="public-claim-card__body">
          {reason && <p className="public-claim-card__notice" role="status">{reason}</p>}

          {selectedRole === 'Alchemist' && formulas.length > 1 && (
            <div className="public-claim-segment" role="radiogroup" aria-label="猜测的角色">
              {formulas.map(item => <button type="button" key={item.id} role="radio" aria-checked={formula === item}
                className={formula === item ? 'is-active' : ''} disabled={!!reason}
                onClick={() => setFormulaTag(item.tag)}>{item.name}</button>)}
            </div>
          )}
          {singleTarget && (
            <div className="public-claim-section">
              <div className={recording ? 'live-seats' : 'public-claim-seats'} role="radiogroup" aria-label="选择目标玩家">
                {seats.map(seat => {
                  const disabled = !!reason || !eligibleSeatIds.has(seat.id);
                  const chosen = target === seat.id;
                  if (recording) return <LiveSeatButton key={seat.id} seat={seat} role="radio" aria-checked={chosen}
                    disabled={disabled} onClick={() => setTarget(chosen ? '' : seat.id)}>
                    {!seat.alive && <small>已死亡</small>}
                  </LiveSeatButton>;
                  return <button key={seat.id} type="button" role="radio" aria-checked={chosen}
                    disabled={disabled}
                    className={`public-claim-seat${chosen ? ' is-selected' : ''}${!seat.alive ? ' is-dead' : ''}`}
                    onClick={() => setTarget(chosen ? '' : seat.id)}>
                    <span className="public-claim-seat__num">{seat.number}号</span>
                    <span className="public-claim-seat__name">{seat.name || '玩家'}</span>
                    {!seat.alive && <span className="public-claim-seat__dead">已死</span>}
                    {chosen && <Check size={14} className="public-claim-seat__check" aria-hidden="true" />}
                  </button>;
                })}
              </div>
            </div>
          )}

          {selectedRole === 'Gossip' && (
            <label className="game-field public-claim-section">
              <span>公开声明内容</span>
              <textarea rows={3} maxLength={512} value={statement} disabled={!!reason}
                onChange={e => setStatement(e.target.value)}
                placeholder="例如：今天有两名玩家中毒。" />
            </label>
          )}

          {selectedRole === 'Juggler' && <JugglerFields snapshot={snapshot} draft={draft} limit={jugglerLimit} disabled={!!reason} />}
          {selectedRole === 'Alsaahir' && <AlsaahirFields snapshot={snapshot} draft={draft} disabled={!!reason} />}
          {selectedRole === 'Yishi' && <div className="guess-options" role="group" aria-label="选择声明在场的角色">
            {snapshot.script?.roles.map(id => <button type="button" key={id} disabled={!!reason}
              aria-pressed={declaredRole === id} onClick={() => setDeclaredRole(id)}>
              <CharacterToken roleId={id} />{roleById(id)?.name ?? id}
            </button>)}
          </div>}

          {selectedRole === 'Goblin' && !reason && <p className="public-claim-callout">我是哥布林。</p>}
          {selectedRole === 'Cultleader' && !reason && <p className="public-claim-callout">请加入我的教派。</p>}
          {selectedRole === 'Geling' && !reason && <p className="public-claim-callout">{performanceInvitation}</p>}
        </div>
      </section>}
    </div>
  </Modal>;
}
