import { useState, type ReactNode } from 'react';
import { Check, Plus, X } from 'lucide-react';
import { roleById } from '../../../shared/roles/catalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { ActionCardShell } from '../actions/ActionCardShell';
import { remoteWriteBlocked, type RoomSnapshot } from '../model';
import type { PanelProps } from '../panels/types';
import { PlayerSelection, RoleSelection } from '../selection/SelectionChoices';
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

function diedToday(snapshot: RoomSnapshot): boolean {
  const selfSeat = snapshot.seats.find(seat => seat.id === snapshot.selfSeatId);
  if (!selfSeat || selfSeat.alive) return false;
  return snapshot.journal.some(entry => entry.day === snapshot.round && entry.event.type === 'life.announced'
    && entry.event.seat === selfSeat.number && !entry.event.alive);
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
  for (const id of candidates) {
    if (!OWN_DAY_ROLES.has(id)) continue;
    if ((id === 'Moonchild' || id === 'Klutz') && !diedToday(snapshot)) continue;
    if (id === 'Juggler' && snapshot.round > 1) continue;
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
  const blocked = snapshot.paused || remoteWriteBlocked(snapshot);
  const seated = snapshot.seats.filter(seat => seat.playerId).map(seat => seat.id);
  const living = snapshot.seats.filter(seat => seat.playerId && seat.alive).map(seat => seat.id);
  const stage = snapshot.dayStage;
  const selfId = snapshot.selfSeatId;
  const seatLabel = (id: string) => {
    const seat = snapshot.seats.find(item => item.id === id);
    return seat ? playerName(seat.number, seat.name) : `${id}号`;
  };

  const visitStageOk = stage === 'chat' || stage === 'nominations';
  const claimStageOk = stage === 'chat' || stage === 'nominations' || stage === 'debate';

  let promptText = '';
  let choice: ReactNode = null;
  let submitLabel = '发动能力';
  let canSubmit = false;
  let disabledReason: string | undefined;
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
  } else if (kind === 'Slayer') {
    promptText = '每局一次，白天公开选择一名玩家；若其为恶魔，该玩家死亡：';
    submitLabel = '发动猎手射击';
    choice = <PlayerSelection snapshot={snapshot} begin={begin} eligible={seated} selected={target ? [target] : []} label="选择猎手射击目标" disabled={blocked || exhausted || submitted} onChange={([id]) => setTarget(id ?? '')} />;
    disabledReason = exhausted ? '本局猎手能力已使用。' : !visitStageOk ? '仅可在公聊或提名阶段发动。' : undefined;
    canSubmit = !disabledReason && !!target;
    onSubmit = () => { if (send({ type: 'slayerClaim', id: target, intentId: crypto.randomUUID() })) { setSubmitted(true); setTarget(''); } };
  } else if (kind === 'Moonchild') {
    promptText = '你今天已死亡，请公开选择一名存活玩家：';
    submitLabel = '发动月之子指认';
    choice = <PlayerSelection snapshot={snapshot} begin={begin} eligible={living} selected={target ? [target] : []} label="选择一名存活玩家" disabled={blocked || submitted} onChange={([id]) => setTarget(id ?? '')} />;
    canSubmit = !!target;
    onSubmit = () => { if (send({ type: 'moonchildClaim', id: target, intentId: crypto.randomUUID() })) { setSubmitted(true); setTarget(''); } };
  } else if (kind === 'Klutz') {
    promptText = '你今天已死亡，请公开选择一名存活玩家；若其为邪恶则你的阵营落败：';
    submitLabel = '发动呆瓜选择';
    choice = <PlayerSelection snapshot={snapshot} begin={begin} eligible={living} selected={target ? [target] : []} label="选择一名存活玩家" disabled={blocked || submitted} onChange={([id]) => setTarget(id ?? '')} />;
    canSubmit = !!target;
    onSubmit = () => { if (send({ type: 'klutzClaim', id: target, intentId: crypto.randomUUID() })) { setSubmitted(true); setTarget(''); } };
  } else if (kind === 'Gossip') {
    promptText = '每个白天可公开发表一句声明；若为真，当夜将有一名玩家死亡：';
    submitLabel = '发表公开造谣';
    choice = <label className="game-field"><span>造谣声明</span><textarea rows={2} maxLength={1000} value={text} disabled={blocked || submitted} onChange={e => setText(e.target.value)} placeholder="输入你要公开声明的内容…" /></label>;
    disabledReason = !visitStageOk ? '仅可在公聊或提名阶段发表造谣。' : undefined;
    canSubmit = !disabledReason && !!text.trim();
    onSubmit = () => { if (send({ type: 'publicClaim', text: text.trim(), intentId: crypto.randomUUID() })) { setSubmitted(true); setText(''); } };
  } else if (kind === 'Juggler') {
    const scriptRoles = snapshot.script?.roles ?? [];
    promptText = '仅在第一个白天，公开猜测最多 5 名玩家的角色：';
    submitLabel = `提交猜测（${jugglerGuesses.length}/5）`;
    choice = <div className="game-stack">
      <div className="day-ability-pair">
        <PlayerSelection snapshot={snapshot} begin={begin} eligible={seated} selected={target ? [target] : []} label="选择玩家" disabled={blocked || jugglerGuesses.length >= 5} onChange={([id]) => setTarget(id ?? '')} />
        <RoleSelection snapshot={snapshot} begin={begin} eligible={scriptRoles} selected={jugglerRole ? [jugglerRole] : []} label="猜测角色" disabled={blocked || jugglerGuesses.length >= 5} onChange={([id]) => setJugglerRole(id ?? '')} />
        <button type="button" className="button button--secondary" disabled={blocked || !target || !jugglerRole || jugglerGuesses.length >= 5} onClick={() => {
          setJugglerGuesses(prev => [...prev, { id: target, roleId: jugglerRole }]);
          setTarget(''); setJugglerRole('');
        }}><Plus size={14} />添加</button>
      </div>
      {jugglerGuesses.length > 0 && <div className="group-choice__drafts">{jugglerGuesses.map((g, i) => (
        <span key={`${g.id}:${g.roleId}:${i}`} className="group-choice__draft-pill">
          <span>{seatLabel(g.id)}</span><strong>{roleById(g.roleId)?.name ?? g.roleId}</strong>
          <button type="button" className="icon-button" aria-label="移除该猜测" onClick={() => setJugglerGuesses(prev => prev.filter((_, idx) => idx !== i))}><X size={12} /></button>
        </span>
      ))}</div>}
    </div>;
    disabledReason = exhausted ? '杂耍师猜测额度已用尽。' : !visitStageOk ? '仅可在公聊或提名阶段猜测。' : undefined;
    canSubmit = !disabledReason && jugglerGuesses.length > 0;
    onSubmit = () => {
      if (send({ type: 'jugglerClaim', ids: jugglerGuesses.map(g => g.id), roleIds: jugglerGuesses.map(g => g.roleId), intentId: crypto.randomUUID() })) {
        setSubmitted(true); setJugglerGuesses([]);
      }
    };
  } else if (kind === 'Goblin') {
    const nominatedMe = stage === 'debate' && snapshot.nomination?.targetId === selfId;
    promptText = '被提名后的辩论阶段，公开宣称自己是哥布林；若今天被处决则你的阵营获胜：';
    submitLabel = '公开宣称自己是哥布林';
    choice = <p className="muted">{nominatedMe ? '你当前正在被提名辩论中，可以立刻公开宣称哥布林身份。' : '仅在自己被提名且处于辩论阶段时可宣称。'}</p>;
    disabledReason = !nominatedMe ? '需在自己被提名后的辩论阶段发动。' : undefined;
    canSubmit = nominatedMe;
    onSubmit = () => { if (send({ type: 'customClaim', key: 'goblin', text: '哥布林', intentId: crypto.randomUUID() })) setSubmitted(true); };
  } else if (kind === 'Alsaahir') {
    const pickedIds = new Set(teamGuesses.map(g => g.id));
    promptText = '每个白天可公开猜测一次场上所有爪牙与恶魔；全部准确则善良获胜：';
    submitLabel = `公开指出邪恶（${teamGuesses.length}人）`;
    choice = <div className="game-stack">
      <div className="day-ability-pair">
        <PlayerSelection snapshot={snapshot} begin={begin} eligible={seated.filter(id => !pickedIds.has(id))} selected={target ? [target] : []} label="选择邪恶玩家" disabled={blocked || exhausted || submitted} onChange={([id]) => setTarget(id ?? '')} />
        <div className="button-row" role="radiogroup" aria-label="邪恶类别">
          <label className="checkbox-row"><input type="radio" name="alsaahir-team" checked={guessTeam === 'minion'} onChange={() => setGuessTeam('minion')} />爪牙</label>
          <label className="checkbox-row"><input type="radio" name="alsaahir-team" checked={guessTeam === 'demon'} onChange={() => setGuessTeam('demon')} />恶魔</label>
        </div>
        <button type="button" className="button button--secondary" disabled={blocked || !target} onClick={() => {
          setTeamGuesses(prev => [...prev, { id: target, team: guessTeam }]);
          setTarget('');
        }}><Plus size={14} />加入</button>
      </div>
      {teamGuesses.length > 0 && <div className="group-choice__drafts">{teamGuesses.map(g => (
        <span key={g.id} className="group-choice__draft-pill">
          <span>{seatLabel(g.id)}</span><strong>{g.team === 'demon' ? '恶魔' : '爪牙'}</strong>
          <button type="button" className="icon-button" aria-label="移除该指认" onClick={() => setTeamGuesses(prev => prev.filter(item => item.id !== g.id))}><X size={12} /></button>
        </span>
      ))}</div>}
    </div>;
    disabledReason = exhausted ? '今日戏法师公开猜测已使用。' : !claimStageOk ? '当前阶段不可发起猜测。' : undefined;
    canSubmit = !disabledReason && teamGuesses.length > 0;
    onSubmit = () => { if (send({ type: 'alsaahirClaim', teamGuesses, intentId: crypto.randomUUID() })) { setSubmitted(true); setTeamGuesses([]); } };
  } else if (kind === 'Psychopath') {
    promptText = '在提名开始前（公聊阶段），可公开选择一名玩家令其立即死亡：';
    submitLabel = '发动精神病患者击杀';
    choice = <PlayerSelection snapshot={snapshot} begin={begin} eligible={seated} selected={target ? [target] : []} label="选择击杀目标" disabled={blocked || stage !== 'chat' || submitted} onChange={([id]) => setTarget(id ?? '')} />;
    disabledReason = stage !== 'chat' ? '仅可在提名开始前的公聊阶段发动。' : undefined;
    canSubmit = !disabledReason && !!target;
    onSubmit = () => { if (send({ type: 'customClaim', key: 'psychopath', text: target, intentId: crypto.randomUUID() })) { setSubmitted(true); setTarget(''); } };
  } else if (kind === 'Cultleader') {
    promptText = '每个白天可公开邀请所有玩家加入教派；若所有善良玩家同意，你的阵营获胜：';
    submitLabel = '发起邪教加入仪式';
    choice = <p className="muted">发起后所有玩家将立即收到「加入 / 不加入」的公开表决卡。</p>;
    disabledReason = !claimStageOk ? '当前阶段不可发起教派仪式。' : undefined;
    canSubmit = !disabledReason;
    onSubmit = () => { if (send({ type: 'customClaim', key: 'cultleader', text: '邀请加入邪教', intentId: crypto.randomUUID() })) setSubmitted(true); };
  } else if (kind === 'DamselGuess') {
    promptText = '场上存在落难少女，任意爪牙整局共有一次机会公开猜出落难少女：';
    submitLabel = '公开猜测落难少女';
    choice = <PlayerSelection snapshot={snapshot} begin={begin} eligible={seated} selected={target ? [target] : []} label="选择猜测的落难少女" disabled={blocked || submitted} onChange={([id]) => setTarget(id ?? '')} />;
    disabledReason = !claimStageOk ? '当前阶段不可发起猜测。' : undefined;
    canSubmit = !disabledReason && !!target;
    onSubmit = () => { if (send({ type: 'damselGuess', id: target, intentId: crypto.randomUUID() })) { setSubmitted(true); setTarget(''); } };
  }

  const prompt = <>
    {isExtra && <span className="action-shell__ability-lead">你正在使用<RoleName id={abilityRoleId} />的能力，</span>}
    {promptText}
  </>;

  const footer = submitted
    ? <p role="status" className="action-shell__status--muted">已提交，等待结算</p>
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
