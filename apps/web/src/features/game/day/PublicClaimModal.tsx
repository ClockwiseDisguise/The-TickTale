import { useEffect, useMemo, useState } from 'react';
import { Check, Megaphone, Plus, X } from 'lucide-react';
import { roleById } from '../../../shared/roles/catalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { Modal } from '../../../shared/ui/Modal';
import { remoteWriteBlocked, type Command, type RoomSnapshot } from '../model';
import { playerName } from '../text/playerName';
import { declarationOwner } from './useDeclarationReview';

export const PUBLIC_CLAIM_ROLE_IDS = [
  'Slayer',
  'Gossip',
  'Juggler',
  'Moonchild',
  'Klutz',
  'Goblin',
  'Alsaahir',
  'Psychopath',
  'Cultleader',
  'Damsel',
] as const;

export type PublicClaimRoleId = (typeof PUBLIC_CLAIM_ROLE_IDS)[number];

interface ClaimMeta {
  title: string;
  timing: string;
  description: string;
  submitLabel: string;
}

const CLAIM_META: Record<PublicClaimRoleId, ClaimMeta> = {
  Slayer: {
    title: '猎手',
    timing: '每局限一次',
    description: '白天公开选择一名玩家；若其为恶魔，该玩家死亡。',
    submitLabel: '发动猎手射击',
  },
  Gossip: {
    title: '造谣者',
    timing: '公聊 / 提名阶段',
    description: '每个白天可公开发表一句声明；若该声明为真，当夜会有一名玩家死亡。',
    submitLabel: '发表公开造谣',
  },
  Juggler: {
    title: '杂耍艺人',
    timing: '首日 · 公聊 / 提名阶段',
    description: '在你的第一个白天，公开猜测最多 5 名玩家的角色。',
    submitLabel: '提交公开猜测',
  },
  Moonchild: {
    title: '月之子',
    timing: '死亡当日',
    description: '当你得知自己死亡时，公开选择一名存活玩家；若其为善良，他将在当晚死亡。',
    submitLabel: '确认月之子指认',
  },
  Klutz: {
    title: '呆瓜',
    timing: '死亡当日',
    description: '当你得知自己死亡时，公开选择一名存活玩家；若其为邪恶，你的阵营落败。',
    submitLabel: '确认呆瓜选择',
  },
  Goblin: {
    title: '哥布林',
    timing: '被提名辩论阶段',
    description: '在自己被提名后的辩论阶段公开宣称是哥布林；若今天被处决，你的阵营获胜。',
    submitLabel: '公开宣称哥布林',
  },
  Alsaahir: {
    title: '戏法师',
    timing: '每个白天限一次',
    description: '公开指出场上所有爪牙与恶魔；若全部准确，善良阵营获胜。',
    submitLabel: '公开指出邪恶',
  },
  Psychopath: {
    title: '精神病患者',
    timing: '提名开始前（公聊阶段）',
    description: '提名开始前公开选择一名玩家，令其立即死亡。',
    submitLabel: '发动公开击杀',
  },
  Cultleader: {
    title: '异教领袖',
    timing: '每个白天',
    description: '公开邀请所有玩家加入教派；若所有善良玩家同意，你的阵营获胜。',
    submitLabel: '发起教派仪式',
  },
  Damsel: {
    title: '落难少女',
    timing: '爪牙整局共一次',
    description: '公开猜测场上哪名玩家是落难少女；猜中则邪恶阵营获胜。',
    submitLabel: '公开猜测落难少女',
  },
};

function jugglerRemaining(snapshot: RoomSnapshot): number {
  const meta = snapshot.dayAbilities?.find(ability => ability.role === 'juggler');
  if (meta) return meta.remaining;
  const self = snapshot.seats.find(seat => seat.id === snapshot.selfSeatId)?.number;
  const used = snapshot.journal.reduce(
    (count, entry) => entry.day === snapshot.round && entry.event.type === 'public.claim'
      && entry.event.seat === self && entry.event.claim.type === 'roleGuess'
      ? count + entry.event.claim.guesses.length
      : count,
    0,
  );
  return Math.max(0, 5 - used);
}

function usedToday(snapshot: RoomSnapshot, roleId: PublicClaimRoleId): boolean {
  if (roleId === 'Juggler') return jugglerRemaining(snapshot) <= 0;
  const meta = snapshot.dayAbilities?.find(ability => ability.role.toLowerCase() === roleId.toLowerCase());
  if (meta) return meta.remaining <= 0;
  const key = roleId === 'Gossip' ? 'statement' : roleId === 'Klutz' ? 'custom' : roleId.toLowerCase();
  return (snapshot.usedDeclarationsToday ?? []).includes(key)
    || [snapshot.pendingDeclarationReview, snapshot.declarationReviewResult]
      .some(item => item && item.day === snapshot.round && declarationOwner(snapshot, item.actor) && 'claim' in item && item.claim.type === key);
}

function diedToday(snapshot: RoomSnapshot, seatNumber: number): boolean {
  const dawnDeath = snapshot.dawn?.day === snapshot.round && snapshot.dawn.deathIds.includes(String(seatNumber));
  return dawnDeath || snapshot.journal.some(entry => entry.day === snapshot.round
    && entry.event.type === 'life.announced'
    && entry.event.seat === seatNumber
    && !entry.event.alive);
}

export function scriptPublicClaimRoles(snapshot: RoomSnapshot): PublicClaimRoleId[] {
  const scriptRoles = snapshot.script?.roles ?? [];
  return PUBLIC_CLAIM_ROLE_IDS.filter(roleId => scriptRoles.includes(roleId));
}

export function canOpenPublicClaim(snapshot: RoomSnapshot): boolean {
  return snapshot.viewer === 'player'
    && snapshot.phase === 'day'
    && !!snapshot.selfSeatId
    && scriptPublicClaimRoles(snapshot).length > 0;
}

function unavailableReason(snapshot: RoomSnapshot, roleId: PublicClaimRoleId): string | undefined {
  if (snapshot.paused) return '对局已暂停，恢复后可发表公开声明。';
  if (remoteWriteBlocked(snapshot)) return '当前连接尚未就绪，暂不可提交声明。';
  if (snapshot.pendingDeclaration || snapshot.pendingDeclarationReview) return '当前已有公开声明正在处理，请稍候。';
  if (usedToday(snapshot, roleId)) return '今日该项公开声明机会已用完。';

  const selfSeat = snapshot.seats.find(seat => seat.id === snapshot.selfSeatId);
  const stage = snapshot.dayStage;
  const alive = selfSeat?.alive === true;
  const deadToday = !!selfSeat && !selfSeat.alive && diedToday(snapshot, selfSeat.number);

  switch (roleId) {
    case 'Slayer':
      return ['accepting', 'execution', 'complete'].includes(stage) ? '当前阶段不可发动猎手声明。' : undefined;
    case 'Gossip':
      if (!alive) return '仅存活玩家可发表造谣声明。';
      return !['chat', 'nominations'].includes(stage) ? '仅可在公聊或提名等待阶段发表造谣。' : undefined;
    case 'Juggler':
      if (!alive) return '仅存活玩家可发表杂耍艺人猜测。';
      return !['chat', 'nominations'].includes(stage) ? '仅可在公聊或提名等待阶段提交猜测。' : undefined;
    case 'Moonchild':
      if (!deadToday) return '仅在自己死亡的当天可发动月之子指认。';
      return ['accepting', 'debate', 'vote'].includes(stage) ? '当前提名或投票阶段暂不可发动。' : undefined;
    case 'Klutz': {
      const meta = snapshot.dayAbilities?.find(ability => ability.role === 'klutz');
      const ok = meta ? selfSeat?.alive === false && meta.publiclyDead === true && meta.remaining > 0 : deadToday;
      if (!ok) return '仅在自己死亡的当天可发动呆瓜选择。';
      return ['accepting', 'debate', 'vote'].includes(stage) ? '当前提名或投票阶段暂不可发动。' : undefined;
    }
    case 'Goblin':
      return stage === 'debate' && snapshot.nomination?.targetId === snapshot.selfSeatId
        ? undefined
        : '仅在自己被提名后的辩论阶段可公开宣称哥布林。';
    case 'Alsaahir':
      return !['chat', 'nominations', 'debate'].includes(stage) ? '当前阶段不可发起戏法师猜测。' : undefined;
    case 'Psychopath':
      return stage !== 'chat' ? '仅可在提名开始前的公聊阶段发动。' : undefined;
    case 'Cultleader':
      return !['chat', 'nominations', 'debate'].includes(stage) ? '当前阶段不可发起教派仪式。' : undefined;
    case 'Damsel':
      return !['chat', 'nominations', 'debate'].includes(stage) ? '当前阶段不可发起落难少女猜测。' : undefined;
  }
}

export function PublicClaimModal({ snapshot, send, onClose }: {
  snapshot: RoomSnapshot;
  send(command: Command): boolean;
  onClose(): void;
}) {
  const roles = useMemo(() => scriptPublicClaimRoles(snapshot), [snapshot]);
  const [selectedRole, setSelectedRole] = useState<PublicClaimRoleId>(() => (
    roles.find(roleId => !unavailableReason(snapshot, roleId)) ?? roles[0] ?? 'Slayer'
  ));
  const [target, setTarget] = useState('');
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
  const livingOnly = selectedRole === 'Moonchild' || selectedRole === 'Klutz';
  const eligibleSeatIds = useMemo(
    () => new Set(seats.filter(seat => !livingOnly || seat.alive).map(seat => seat.id)),
    [seats, livingOnly],
  );

  useEffect(() => {
    if (target && !eligibleSeatIds.has(target)) setTarget('');
  }, [target, eligibleSeatIds]);

  const roleCatalog = roleById(selectedRole);
  const meta = CLAIM_META[selectedRole];
  const reason = unavailableReason(snapshot, selectedRole);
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
    setSelectedRole(roleId);
    setTarget('');
  }

  let canSubmit = false;
  if (!reason) {
    if (selectedRole === 'Slayer' || selectedRole === 'Moonchild' || selectedRole === 'Klutz' || selectedRole === 'Psychopath' || selectedRole === 'Damsel') {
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
        accepted = send({ type: 'customClaim', key: 'cultleader', text: '邀请加入邪教', intentId });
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

  return <Modal title="发表公开声明" onClose={onClose} footer={<>
    <button type="button" className="button button--secondary" onClick={onClose}>取消</button>
    <button type="button" className="button button--primary" disabled={!canSubmit} onClick={handleSubmit}>
      <Megaphone size={15} aria-hidden="true" />{submitText}
    </button>
  </>}>
    <div className="public-claim-modal">
      <div className="public-claim-roles" role="tablist" aria-label="选择公开声明角色">
        {roles.map(roleId => {
          const role = roleById(roleId);
          const active = roleId === selectedRole;
          const used = usedToday(snapshot, roleId);
          const blocked = !!unavailableReason(snapshot, roleId);
          return <button key={roleId} type="button" role="tab" aria-selected={active}
            className={`public-claim-role${active ? ' is-active' : ''}${blocked ? ' is-unavailable' : ''}`}
            onClick={() => selectRole(roleId)}>
            <RoleIcon role={role} size={28} />
            <span className="public-claim-role__name">{role?.name ?? CLAIM_META[roleId].title}</span>
            {used && <span className="public-claim-role__tag">已用</span>}
          </button>;
        })}
      </div>

      <section className="public-claim-card" aria-label={meta.title}>
        <header className="public-claim-card__head">
          <RoleIcon role={roleCatalog} size={46} />
          <div className="public-claim-card__title">
            <div className="public-claim-card__heading">
              <h3>{roleCatalog?.name ?? meta.title}</h3>
              <span className="public-claim-card__timing">{meta.timing}</span>
            </div>
            <p className="public-claim-card__desc">{meta.description}</p>
          </div>
        </header>

        <div className="public-claim-card__body">
          {reason && <p className="public-claim-card__notice" role="status">{reason}</p>}

          {(selectedRole === 'Slayer' || selectedRole === 'Moonchild' || selectedRole === 'Klutz' || selectedRole === 'Psychopath' || selectedRole === 'Damsel') && (
            <div className="public-claim-section">
              <p className="public-claim-section__label">
                {livingOnly ? '选择一名存活玩家' : '选择目标玩家'}
              </p>
              <div className="public-claim-seats" role="radiogroup" aria-label="选择目标玩家">
                {seats.map(seat => {
                  const disabled = !!reason || !eligibleSeatIds.has(seat.id);
                  const chosen = target === seat.id;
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
              <textarea rows={3} maxLength={1000} value={statement} disabled={!!reason}
                onChange={e => setStatement(e.target.value)}
                placeholder="输入你要向全场公开发表的声明内容…" />
            </label>
          )}

          {selectedRole === 'Juggler' && (
            <div className="public-claim-section">
              <p className="public-claim-section__label">添加猜测（今日剩余额度：{jugglerLimit}）</p>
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
              <p className="public-claim-section__label">添加指认的邪恶玩家</p>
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

          {selectedRole === 'Goblin' && !reason && (
            <p className="public-claim-callout">点击下方按钮后，将向全场公开宣称自己是哥布林。</p>
          )}

          {selectedRole === 'Cultleader' && !reason && (
            <p className="public-claim-callout">发起后，所有玩家将立即收到「加入 / 不加入」的公开表决卡。</p>
          )}
        </div>
      </section>
    </div>
  </Modal>;
}
