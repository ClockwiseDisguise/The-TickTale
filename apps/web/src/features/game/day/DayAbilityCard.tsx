import { useEffect, useState, type ReactNode } from 'react';
import { Check, Plus, X } from 'lucide-react';
import { roleById } from '../../../shared/roles/catalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { ActionCardShell } from '../actions/ActionCardShell';
import { remoteWriteBlocked, type RoomSnapshot } from '../model';
import type { PanelProps } from '../panels/types';
import { PlayerSelection, RoleSelection } from '../selection/SelectionChoices';
import { ChoiceResultCard } from '../night/NightInformation';
import { CLAIM_META, PUBLIC_CLAIM_ROLE_IDS, alchemistCommand, diedToday, jugglerProgress, jugglerRemaining, ownAlchemistGuess, unavailableReason, usedToday, type PublicClaimRoleId } from './declarations';
import { RoleName } from '../text/GameText';
import { playerName } from '../text/playerName';
import { isPrivateVisit, visitCompleted, PrivateVisit, type PrivateVisitKind } from './PrivateVisit';

export type DayAbilityKind =
  | PrivateVisitKind
  | 'Slayer' | 'Moonchild' | 'Klutz' | 'Gossip' | 'Juggler'
  | 'Goblin' | 'Alsaahir' | 'Psychopath' | 'Cultleader' | 'DamselGuess' | 'Alchemist' | 'Magician';

const OWN_DAY_ROLES = new Set<string>([
  'Artist', 'Savant', 'Fisherman', 'Puzzlemaster',
  'Slayer', 'Moonchild', 'Klutz', 'Gossip', 'Juggler',
  'Goblin', 'Alsaahir', 'Psychopath', 'Cultleader', 'Alchemist', 'Magician',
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
    if (isPrivateVisit(id) && visitCompleted(snapshot, id)) continue;
    const claim = claimRole(id as DayAbilityKind);
    if (claim && usedToday(snapshot, claim)) continue;
    if (id === 'Slayer' && id === ownRole.id && snapshot.myRole.remaining === 0) continue;
    if ((id === 'Alchemist' || id === 'Magician') && (!ownAlchemistGuess(snapshot, id) || snapshot.dayStage !== 'complete' || !snapshot.executedToday)) continue;
    if (id === 'Moonchild' && !diedToday(snapshot)) continue;
    if (id === 'Klutz' && (me?.alive || !(diedToday(snapshot) || snapshot.dayAbilities?.some(item => item.role === 'klutz' && item.publiclyDead)))) continue;
    if (id === 'Juggler' && snapshot.round !== firstDay) continue;
    if (id !== 'Moonchild' && id !== 'Klutz' && id !== 'Goblin' && !me?.alive) continue;
    kinds.push(id as DayAbilityKind);
  }
  if (ownRole.category === 'minion' && snapshot.script?.roles.includes('Damsel') && !usedToday(snapshot, 'Damsel')) {
    kinds.push('DamselGuess');
  }
  return kinds;
}

type DayCardProps = Pick<PanelProps, 'snapshot' | 'begin' | 'send'>;

export function DayAbilityCard({ kind, ...props }: DayCardProps & { kind: DayAbilityKind }) {
  const guessing = kind === 'Alchemist' || kind === 'Magician';
  const guess = guessing && props.snapshot.dayAbilities?.find(item => item.role === kind.toLowerCase());
  if (guessing && (!guess || !ownAlchemistGuess(props.snapshot, kind))) return null;
  return isPrivateVisit(kind) ? <PrivateVisit {...props} kind={kind} /> : <DeclarationAbilityCard key={guess ? guess.epoch : kind} {...props} kind={kind} />;
}

function DeclarationAbilityCard({ kind, snapshot, begin, send }: DayCardProps & { kind: Exclude<DayAbilityKind, PrivateVisitKind> }) {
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
  const seatLabel = (id: string) => {
    const seat = snapshot.seats.find(item => item.id === id);
    return seat ? playerName(seat.number, seat.name) : `${id}号`;
  };

  const formula = kind === 'Alchemist' || kind === 'Magician' ? ownAlchemistGuess(snapshot, kind) : undefined;
  const promptText = kind === 'Juggler' ? jugglerProgress(limit, jugglerGuesses.length) : meta?.prompt.replace('{n}', String(limit)).replace('{role}', formula?.name ?? '') ?? '';
  let choice: ReactNode = null;
  let submitLabel = meta?.submitLabel ?? '发动能力';
  let canSubmit = false;
  const disabledReason = declaration && unavailableReason(snapshot, declaration);
  let onSubmit = () => {};

  if (kind === 'Gossip') {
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
    const livingOnly = kind === 'Moonchild' || kind === 'Klutz' || kind === 'Alchemist' || kind === 'Magician';
    const label = livingOnly ? '选择一名存活玩家' : kind === 'Slayer' ? '选择猎手射击目标'
      : kind === 'Psychopath' ? '选择击杀目标' : '选择猜测的落难少女';
    const eligible = livingOnly ? living : seated;
    choice = <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} selected={target ? [target] : []}
      label={label} disabled={blocked || !!disabledReason || submitted} onChange={([id]) => setTarget(id ?? '')} />;
    canSubmit = eligible.includes(target);
    onSubmit = () => {
      const intentId = crypto.randomUUID();
      if (kind === 'Alchemist' || kind === 'Magician') {
        const command = alchemistCommand(snapshot, formula?.tag, target, intentId);
        if (command && send(command)) setSubmitted(true);
        return;
      }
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

  const receipt = kind === 'Gossip' || kind === 'Goblin' || kind === 'Cultleader' ? '内容已提交' : '选择已提交';
  const footer = submitted
    ? <p role="status" className="action-shell__status--muted">{receipt}</p>
    : disabledReason
      ? <p role="status" className="action-shell__status--muted">{disabledReason}</p>
      : <button type="button" className="button button--primary button--wide" data-selection-submit disabled={blocked || !canSubmit} onClick={onSubmit}>
          <Check size={16} />{submitLabel}
        </button>;

  return <div data-selection-form><ActionCardShell viewer="player" abilityRoleId={abilityRoleId}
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
