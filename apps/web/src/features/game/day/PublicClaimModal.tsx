import { useEffect, useMemo, useState } from 'react';
import { Check, Megaphone, Plus, X } from 'lucide-react';
import { roleById } from '../../../shared/roles/catalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { Modal } from '../../../shared/ui/Modal';
import { LiveSeatButton } from '../../single-player/live-storytelling/LiveSeatButton';
import { remoteWriteBlocked, type Command, type RoomSnapshot } from '../model';
import { playerName } from '../text/playerName';
import { VisitFields, type PrivateVisitKind } from './PrivateVisit';
import { CLAIM_META, PUBLIC_CLAIM_ROLE_IDS, alchemistCommand, alchemistOptions, jugglerProgress, jugglerRemaining, unavailableReason, usedToday, type PublicClaimRoleId } from './declarations';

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
  send(command: Command): boolean;
  onClose(): void;
  recording?: { name: string; visits: PrivateVisitKind[]; busy: boolean; error: string };
}) {
  const privateOnly = !!recording?.visits.length;
  const roles = useMemo(() => privateOnly ? [] : scriptPublicClaimRoles(snapshot), [privateOnly, snapshot]);
  const [visit, setVisit] = useState<PrivateVisitKind | undefined>(() =>
    roles.some(role => !unavailableReason(snapshot, role)) ? undefined : recording?.visits[0]);
  const visiting = visit && recording?.visits.includes(visit);
  const [selectedRole, setSelectedRole] = useState<PublicClaimRoleId>(() => (
    roles.find(roleId => !unavailableReason(snapshot, roleId)) ?? roles[0] ?? 'Slayer'
  ));
  const [target, setTarget] = useState('');
  const [formulaTag, setFormulaTag] = useState('');
  const formulas = alchemistOptions(snapshot, selectedRole ?? 'Alchemist');
  const formula = formulas.find(item => item.tag === formulaTag) ?? formulas[0];
  const [statement, setStatement] = useState('');
  const [jugglerSeat, setJugglerSeat] = useState('');
  const [jugglerRole, setJugglerRole] = useState('');
  const [jugglerGuesses, setJugglerGuesses] = useState<{ id: string; roleId: string }[]>([]);
  const [alsaahirSeat, setAlsaahirSeat] = useState('');
  const [alsaahirTeam, setAlsaahirTeam] = useState<'minion' | 'demon'>('minion');
  const [teamGuesses, setTeamGuesses] = useState<{ id: string; team: 'minion' | 'demon' }[]>([]);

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
    : unavailableReason(snapshot, selectedRole);
  const jugglerLimit = jugglerRemaining(snapshot);
  const scriptRoleOptions = useMemo(
    () => (snapshot.script?.roles ?? [])
      .map(id => ({ id, name: roleById(id)?.name ?? id }))
      .filter(item => item.name),
    [snapshot.script?.roles],
  );

  const seatLabel = (id: string) => {
    const seat = seats.find(item => item.id === id);
    return seat ? playerName(seat.number, seat.name) : `${id}号`;
  };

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
    } else if (selectedRole === 'Juggler') {
      canSubmit = jugglerGuesses.length > 0 && jugglerGuesses.length <= jugglerLimit;
    } else if (selectedRole === 'Alsaahir') {
      canSubmit = teamGuesses.length > 0;
    } else if (selectedRole === 'Goblin' || selectedRole === 'Cultleader') {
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

  const pickedAlsaahirIds = new Set(teamGuesses.map(g => g.id));
  const submitText = selectedRole === 'Juggler'
    ? `${meta.submitLabel}（${jugglerGuesses.length}/${jugglerLimit}）`
    : selectedRole === 'Alsaahir'
      ? `${meta.submitLabel}（${teamGuesses.length}人）`
      : meta.submitLabel;

  return <Modal period="day" title={recording ? `${recording.name} · ${visiting ? '私访' : '公开声明'}` : '发表公开声明'}
    dismissible={!recording?.busy} onClose={onClose} footer={!visiting && <>
    <button type="button" className="button button--secondary" disabled={recording?.busy} onClick={onClose}>取消</button>
    <button type="button" className="button button--primary" disabled={!canSubmit} onClick={handleSubmit}>
      <Megaphone size={15} aria-hidden="true" />{recording ? '记录声明' : submitText}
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
          const blocked = !!unavailableReason(snapshot, roleId);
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
              <span className="public-claim-card__timing">{meta.timing}</span>
            </div>
            <p className="public-claim-card__desc">{selectedRole === 'Juggler' ? jugglerProgress(jugglerLimit, jugglerGuesses.length) : meta.prompt.replace('{n}', String(jugglerLimit)).replace('{role}', formula?.name ?? '')}</p>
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

          {selectedRole === 'Juggler' && (
            <div className="public-claim-section">
              <p className="public-claim-section__label">添加猜测</p>
              <div className="public-claim-builder">
                <select aria-label="选择被猜测玩家" value={jugglerSeat} disabled={!!reason || jugglerGuesses.length >= jugglerLimit}
                  onChange={e => setJugglerSeat(e.target.value)}>
                  <option value="">选择玩家…</option>
                  {seats.map(seat => <option key={seat.id} value={seat.id}>{playerName(seat.number, seat.name)}</option>)}
                </select>
                <select aria-label="选择猜测角色" value={jugglerRole} disabled={!!reason || jugglerGuesses.length >= jugglerLimit}
                  onChange={e => setJugglerRole(e.target.value)}>
                  <option value="">选择角色…</option>
                  {scriptRoleOptions.map(role => <option key={role.id} value={role.id}>{role.name}</option>)}
                </select>
                <button type="button" className="button button--secondary"
                  disabled={!!reason || !jugglerSeat || !jugglerRole || jugglerGuesses.length >= jugglerLimit}
                  onClick={() => {
                    setJugglerGuesses(prev => [...prev, { id: jugglerSeat, roleId: jugglerRole }]);
                    setJugglerSeat('');
                    setJugglerRole('');
                  }}>
                  <Plus size={14} />添加
                </button>
              </div>
              {jugglerGuesses.length > 0 && <div className="group-choice__drafts">
                {jugglerGuesses.map((g, index) => (
                  <span key={`${g.id}:${g.roleId}:${index}`} className="group-choice__draft-pill">
                    <span>{seatLabel(g.id)}</span>
                    <strong>{roleById(g.roleId)?.name ?? g.roleId}</strong>
                    <button type="button" className="icon-button" aria-label="移除该猜测"
                      onClick={() => setJugglerGuesses(prev => prev.filter((_, idx) => idx !== index))}>
                      <X size={12} />
                    </button>
                  </span>
                ))}
              </div>}
            </div>
          )}

          {selectedRole === 'Alsaahir' && (
            <div className="public-claim-section">
              <p className="public-claim-section__label">添加爪牙或恶魔</p>
              <div className="public-claim-builder">
                <select aria-label="选择邪恶玩家" value={alsaahirSeat} disabled={!!reason}
                  onChange={e => setAlsaahirSeat(e.target.value)}>
                  <option value="">选择玩家…</option>
                  {seats.filter(seat => !pickedAlsaahirIds.has(seat.id)).map(seat => (
                    <option key={seat.id} value={seat.id}>{playerName(seat.number, seat.name)}</option>
                  ))}
                </select>
                <div className="public-claim-segment" role="radiogroup" aria-label="邪恶类别">
                  <button type="button" role="radio" aria-checked={alsaahirTeam === 'minion'}
                    className={alsaahirTeam === 'minion' ? 'is-active' : ''}
                    disabled={!!reason} onClick={() => setAlsaahirTeam('minion')}>爪牙</button>
                  <button type="button" role="radio" aria-checked={alsaahirTeam === 'demon'}
                    className={alsaahirTeam === 'demon' ? 'is-active' : ''}
                    disabled={!!reason} onClick={() => setAlsaahirTeam('demon')}>恶魔</button>
                </div>
                <button type="button" className="button button--secondary"
                  disabled={!!reason || !alsaahirSeat}
                  onClick={() => {
                    setTeamGuesses(prev => [...prev, { id: alsaahirSeat, team: alsaahirTeam }]);
                    setAlsaahirSeat('');
                  }}>
                  <Plus size={14} />加入
                </button>
              </div>
              {teamGuesses.length > 0 && <div className="group-choice__drafts">
                {teamGuesses.map(g => (
                  <span key={g.id} className="group-choice__draft-pill">
                    <span>{seatLabel(g.id)}</span>
                    <strong>{g.team === 'demon' ? '恶魔' : '爪牙'}</strong>
                    <button type="button" className="icon-button" aria-label="移除该指认"
                      onClick={() => setTeamGuesses(prev => prev.filter(item => item.id !== g.id))}>
                      <X size={12} />
                    </button>
                  </span>
                ))}
              </div>}
            </div>
          )}

          {selectedRole === 'Goblin' && !reason && <p className="public-claim-callout">我是哥布林。</p>}
          {selectedRole === 'Cultleader' && !reason && <p className="public-claim-callout">请加入我的教派。</p>}
        </div>
      </section>}
    </div>
  </Modal>;
}
