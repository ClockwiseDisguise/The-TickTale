import { useEffect, useState, type ReactNode } from 'react';
import { Check, Plus, X } from 'lucide-react';
import { roleById } from '../../../shared/roles/catalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { ActionCardShell } from '../actions/ActionCardShell';
import { remoteWriteBlocked, type RoomSnapshot } from '../model';
import type { PanelProps } from '../panels/types';
import { PlayerSelection, RoleSelection } from '../selection/SelectionChoices';
import { ChoiceResultCard } from '../night/NightInformation';
import { CLAIM_META, PUBLIC_CLAIM_ROLE_IDS, diedToday, jugglerRemaining, unavailableReason, type PublicClaimRoleId } from './declarations';
import { RoleName } from '../text/GameText';
import { playerName } from '../text/playerName';

export type DayAbilityKind =
  | 'Artist' | 'Savant' | 'Fisherman' | 'Puzzlemaster'
  | 'Slayer' | 'Moonchild' | 'Klutz' | 'Gossip' | 'Juggler'
  | 'Goblin' | 'Alsaahir' | 'Psychopath' | 'Cultleader' | 'DamselGuess';

const OWN_DAY_ROLES = new Set<string>([
  'Artist', 'Savant', 'Fisherman', 'Puzzlemaster',
  'Slayer', 'Moonchild', 'Klutz', 'Gossip', 'Juggler',
  'Goblin', 'Alsaahir', 'Psychopath', 'Cultleader',
]);

function claimRole(kind: DayAbilityKind): PublicClaimRoleId | undefined {
  return kind === 'DamselGuess' ? 'Damsel' : PUBLIC_CLAIM_ROLE_IDS.find(role => role === kind);
}

/** Collects daytime ability cards the player genuinely owns (primary role + known extra abilities + Minion Damsel guess). */
export function ownDayAbilityKinds(snapshot: RoomSnapshot): DayAbilityKind[] {
  if (snapshot.viewer !== 'player' || snapshot.phase !== 'day' || !snapshot.myRole) return [];
  const ownRole = roleById(snapshot.myRole.roleId);
  if (!ownRole) return [];
  const candidates = [...new Set([
    ownRole.id,
    ...(snapshot.myRole.abilityRoleIds ?? []),
    ...(snapshot.myRole.abilityRoleId ? [snapshot.myRole.abilityRoleId] : []),
  ])];
  const me = snapshot.seats.find(seat => seat.id === snapshot.selfSeatId);
  const kinds: DayAbilityKind[] = [];
  const firstDay = snapshot.dayAbilities?.find(ability => ability.role === 'juggler')?.firstDay ?? 1;
  for (const id of candidates) {
    if (!OWN_DAY_ROLES.has(id)) continue;
    if (id === 'Moonchild' && !diedToday(snapshot)) continue;
    if (id === 'Klutz' && (me?.alive || !(diedToday(snapshot) || snapshot.dayAbilities?.some(item => item.role === 'klutz' && item.publiclyDead)))) continue;
    if (id === 'Juggler' && snapshot.round !== firstDay) continue;
    if (id !== 'Moonchild' && id !== 'Klutz' && id !== 'Goblin' && !me?.alive) continue;
    kinds.push(id as DayAbilityKind);
  }
  if (ownRole.category === 'minion' && snapshot.script?.roles.includes('Damsel')) {
    kinds.push('DamselGuess');
  }
  return kinds;
}

function abilityRemaining(snapshot: RoomSnapshot, backendId: string): number | undefined {
  return snapshot.dayAbilities?.find(item => item.role.toLowerCase() === backendId.toLowerCase())?.remaining;
}

export function DayAbilityCard({ kind, snapshot, begin, send }: Pick<PanelProps, 'snapshot' | 'begin' | 'send'> & { kind: DayAbilityKind }) {
  const [target, setTarget] = useState('');
  const [text, setText] = useState('');
  const [jugglerGuesses, setJugglerGuesses] = useState<{ id: string; roleId: string }[]>([]);
  const [jugglerRole, setJugglerRole] = useState('');
  const [teamGuesses, setTeamGuesses] = useState<{ id: string; team: 'minion' | 'demon' }[]>([]);
  const [guessTeam, setGuessTeam] = useState<'minion' | 'demon'>('minion');
  const [submitted, setSubmitted] = useState(false);

  const ownRole = roleById(snapshot.myRole?.roleId);
  const abilityRoleId = kind === 'DamselGuess' ? 'Damsel' : kind;
  const isExtra = !!ownRole && kind !== 'DamselGuess' && ownRole.id !== abilityRoleId;
  const headerRole = ownRole ?? roleById(abilityRoleId);
  const declaration = claimRole(kind);
  const meta = declaration && CLAIM_META[declaration];
  const limit = kind === 'Juggler' ? jugglerRemaining(snapshot) : 0;
  useEffect(() => {
    if (kind === 'Juggler') {
      setJugglerGuesses([]);
      setSubmitted(false);
    }
  }, [kind, limit]);
  useEffect(() => {
    if (declaration && (snapshot.network.error || snapshot.network.commandFailure)) setSubmitted(false);
  }, [declaration, snapshot.network.error, snapshot.network.commandFailure]);
  useEffect(() => {
    if (kind === 'Goblin' && snapshot.dayStage !== 'debate') setSubmitted(false);
  }, [kind, snapshot.dayStage]);
  const blocked = snapshot.paused || remoteWriteBlocked(snapshot) || !!(declaration && (snapshot.pendingDeclaration || snapshot.pendingDeclarationReview));
  const seated = snapshot.seats.filter(seat => seat.playerId).map(seat => seat.id);
  const living = snapshot.seats.filter(seat => seat.playerId && seat.alive).map(seat => seat.id);
  const stage = snapshot.dayStage;
  const seatLabel = (id: string) => {
    const seat = snapshot.seats.find(item => item.id === id);
    return seat ? playerName(seat.number, seat.name) : `${id}号`;
  };

  const visitStageOk = stage === 'chat' || stage === 'nominations';

  let promptText = meta?.prompt.replace('{n}', String(limit)) ?? '';
  let choice: ReactNode = null;
  let submitLabel = meta?.submitLabel ?? '发动能力';
  let canSubmit = false;
  let disabledReason = declaration && unavailableReason(snapshot, declaration);
  let onSubmit = () => {};

  const rem = abilityRemaining(snapshot, kind === 'DamselGuess' ? 'damsel' : kind.toLowerCase());
  const exhausted = rem !== undefined && rem <= 0;

  if (kind === 'Artist') {
    promptText = '私访说书人，提出一个可以用「是 / 否 / 我不知道」回答的问题（每局限一次）：';
    submitLabel = '向说书人提问';
    choice = <label className="game-field"><span>提问内容</span><textarea rows={2} maxLength={4096} value={text} disabled={blocked || exhausted || submitted} onChange={e => setText(e.target.value)} placeholder="输入你想向说书人提出的是非问题…" /></label>;
    disabledReason = exhausted ? '本局艺术家能力已使用。' : !visitStageOk ? '仅可在公聊或提名阶段私访说书人。' : undefined;
    canSubmit = !disabledReason && !!text.trim();
    onSubmit = () => { if (send({ type: 'privateVisit', key: 'artist', text: text.trim(), intentId: crypto.randomUUID() })) { setSubmitted(true); setText(''); } };
  } else if (kind === 'Savant') {
    promptText = '每天可私访说书人一次，获取两条信息（其中一条为真，一条为假）：';
    submitLabel = '私访说书人';
    choice = <p className="muted">点击下方按钮发起今日博学者私访，说书人将私密回复两条陈述。</p>;
    disabledReason = exhausted ? '今日已私访过说书人。' : !visitStageOk ? '仅可在公聊或提名阶段私访说书人。' : undefined;
    canSubmit = !disabledReason;
    onSubmit = () => { if (send({ type: 'privateVisit', key: 'savant', intentId: crypto.randomUUID() })) setSubmitted(true); };
  } else if (kind === 'Fisherman') {
    promptText = '每局可私访说书人一次，获取一条帮助善良阵营获胜的行动建议：';
    submitLabel = '请求行动建议';
    choice = <p className="muted">点击下方按钮私访说书人，说书人将私密回复一条建议。</p>;
    disabledReason = exhausted ? '本局渔夫能力已使用。' : !visitStageOk ? '仅可在公聊或提名阶段私访说书人。' : undefined;
    canSubmit = !disabledReason;
    onSubmit = () => { if (send({ type: 'privateVisit', key: 'fisherman', intentId: crypto.randomUUID() })) setSubmitted(true); };
  } else if (kind === 'Puzzlemaster') {
    promptText = '每局可私访说书人一次，猜测哪名玩家因你而醉酒；猜中将得知恶魔是谁：';
    submitLabel = '提交醉酒猜测';
    choice = <PlayerSelection snapshot={snapshot} begin={begin} eligible={seated} selected={target ? [target] : []} label="选择猜测的醉酒玩家" disabled={blocked || exhausted || submitted} onChange={([id]) => setTarget(id ?? '')} />;
    disabledReason = exhausted ? '本局解谜大师能力已使用。' : !visitStageOk ? '仅可在公聊或提名阶段私访说书人。' : undefined;
    canSubmit = !disabledReason && !!target;
    onSubmit = () => { if (send({ type: 'privateVisit', key: 'puzzlemaster', id: target, intentId: crypto.randomUUID() })) { setSubmitted(true); setTarget(''); } };
  } else if (kind === 'Gossip') {
    choice = <label className="game-field"><span>造谣声明</span><textarea rows={2} maxLength={512} value={text} disabled={blocked || !!disabledReason || submitted} onChange={event => setText(event.target.value)} placeholder="例如：今天有两名玩家中毒。" /></label>;
    canSubmit = !!text.trim();
    onSubmit = () => { if (send({ type: 'publicClaim', text: text.trim(), intentId: crypto.randomUUID() })) setSubmitted(true); };
  } else if (kind === 'Juggler') {
    const scriptRoles = snapshot.script?.roles ?? [];
    submitLabel += `（${jugglerGuesses.length}/${limit}）`;
    const full = blocked || submitted || !!disabledReason || jugglerGuesses.length >= limit;
    choice = <div className="game-stack">
      <div className="day-ability-pair">
        <PlayerSelection snapshot={snapshot} begin={begin} eligible={seated} selected={target ? [target] : []} label="选择玩家" disabled={full} onChange={([id]) => setTarget(id ?? '')} />
        <RoleSelection snapshot={snapshot} begin={begin} eligible={scriptRoles} selected={jugglerRole ? [jugglerRole] : []} label="猜测角色" disabled={full} onChange={([id]) => setJugglerRole(id ?? '')} />
        <button type="button" className="button button--secondary" disabled={full || !target || !jugglerRole} onClick={() => {
          setJugglerGuesses(prev => [...prev, { id: target, roleId: jugglerRole }]);
          setTarget(''); setJugglerRole('');
        }}><Plus size={14} />添加</button>
      </div>
      {jugglerGuesses.length > 0 && <div className="group-choice__drafts">{jugglerGuesses.map((g, i) => (
        <span key={`${g.id}:${g.roleId}:${i}`} className="group-choice__draft-pill">
          <span>{seatLabel(g.id)}</span><strong>{roleById(g.roleId)?.name ?? g.roleId}</strong>
          <button type="button" className="icon-button" aria-label="移除该猜测" disabled={submitted} onClick={() => setJugglerGuesses(prev => prev.filter((_, idx) => idx !== i))}><X size={12} /></button>
        </span>
      ))}</div>}
    </div>;
    canSubmit = jugglerGuesses.length > 0 && jugglerGuesses.length <= limit;
    onSubmit = () => {
      if (send({ type: 'jugglerClaim', ids: jugglerGuesses.map(g => g.id), roleIds: jugglerGuesses.map(g => g.roleId), intentId: crypto.randomUUID() })) {
        setSubmitted(true);
      }
    };
  } else if (kind === 'Goblin' || kind === 'Cultleader') {
    const invitation = kind === 'Cultleader';
    const statement = invitation ? '请加入我的教派。' : '我是哥布林。';
    choice = invitation ? <p>{statement}</p> : <ChoiceResultCard seats={snapshot.seats} playerIds={[]} roleIds={['Goblin']} />;
    canSubmit = true;
    onSubmit = () => {
      if (send({ type: 'customClaim', key: kind.toLowerCase(), text: invitation ? statement : '哥布林', intentId: crypto.randomUUID() })) setSubmitted(true);
    };
  } else if (kind === 'Alsaahir') {
    const pickedIds = new Set(teamGuesses.map(g => g.id));
    submitLabel += `（${teamGuesses.length}人）`;
    const locked = blocked || !!disabledReason || submitted;
    choice = <div className="game-stack">
      <div className="day-ability-pair">
        <PlayerSelection snapshot={snapshot} begin={begin} eligible={seated.filter(id => !pickedIds.has(id))} selected={target ? [target] : []} label="选择邪恶玩家" disabled={locked} onChange={([id]) => setTarget(id ?? '')} />
        <div className="button-row" role="radiogroup" aria-label="邪恶类别">
          <label className="checkbox-row"><input type="radio" name="alsaahir-team" disabled={locked} checked={guessTeam === 'minion'} onChange={() => setGuessTeam('minion')} />爪牙</label>
          <label className="checkbox-row"><input type="radio" name="alsaahir-team" disabled={locked} checked={guessTeam === 'demon'} onChange={() => setGuessTeam('demon')} />恶魔</label>
        </div>
        <button type="button" className="button button--secondary" disabled={locked || !target} onClick={() => {
          setTeamGuesses(prev => [...prev, { id: target, team: guessTeam }]);
          setTarget('');
        }}><Plus size={14} />加入</button>
      </div>
      {teamGuesses.length > 0 && <div className="group-choice__drafts">{teamGuesses.map(g => (
        <span key={g.id} className="group-choice__draft-pill">
          <span>{seatLabel(g.id)}</span><strong>{g.team === 'demon' ? '恶魔' : '爪牙'}</strong>
          <button type="button" className="icon-button" aria-label="移除该指认" disabled={submitted} onClick={() => setTeamGuesses(prev => prev.filter(item => item.id !== g.id))}><X size={12} /></button>
        </span>
      ))}</div>}
    </div>;
    canSubmit = !disabledReason && teamGuesses.length > 0;
    onSubmit = () => { if (send({ type: 'alsaahirClaim', teamGuesses, intentId: crypto.randomUUID() })) { setSubmitted(true); } };
  } else {
    const livingOnly = kind === 'Moonchild' || kind === 'Klutz';
    const label = livingOnly ? '选择一名存活玩家' : kind === 'Slayer' ? '选择猎手射击目标'
      : kind === 'Psychopath' ? '选择击杀目标' : '选择猜测的落难少女';
    const eligible = livingOnly ? living : seated;
    choice = <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} selected={target ? [target] : []}
      label={label} disabled={blocked || !!disabledReason || submitted} onChange={([id]) => setTarget(id ?? '')} />;
    canSubmit = eligible.includes(target);
    onSubmit = () => {
      const intentId = crypto.randomUUID();
      const accepted = kind === 'Psychopath'
        ? send({ type: 'customClaim', key: 'psychopath', text: target, intentId })
        : send({ type: ({ Slayer: 'slayerClaim', Moonchild: 'moonchildClaim', Klutz: 'klutzClaim', DamselGuess: 'damselGuess' } as const)[kind], id: target, intentId });
      if (accepted) setSubmitted(true);
    };
  }

  const prompt = <>
    {isExtra && <span className="action-shell__ability-lead">你正在使用<RoleName id={abilityRoleId} />的能力，</span>}
    {promptText}
  </>;

  const receipt = !declaration ? '已提交，等待结算'
    : kind === 'Gossip' || kind === 'Goblin' || kind === 'Cultleader' ? '内容已提交' : '选择已提交';
  const footer = submitted
    ? <p role="status" className="action-shell__status--muted">{receipt}</p>
    : disabledReason
      ? <p role="status" className="action-shell__status--muted">{disabledReason}</p>
      : <button type="button" className="button button--primary button--wide" data-selection-submit disabled={blocked || !canSubmit} onClick={onSubmit}>
          <Check size={16} />{submitLabel}
        </button>;

  return <div data-selection-form><ActionCardShell viewer="player"
    header={<div className="action-shell__role">
      <RoleIcon role={headerRole} size={56} />
      <div className="action-shell__identity">
        <h3>{headerRole ? <RoleName id={headerRole.id} /> : '白天能力'}</h3>
      </div>
    </div>}
    prompt={prompt}
    choice={choice}
    footer={footer}
  /></div>;
}
