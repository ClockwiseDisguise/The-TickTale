import { useState } from 'react';
import { ROLES, roleById } from '../../../shared/roles/catalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { ActionCardShell } from '../actions/ActionCardShell';
import { remoteWriteBlocked, type Seat, type StorytellerSnapshot } from '../model';
import { ActionIcon } from '../night/ActionIcon';
import type { AskConfirm, PanelProps } from '../panels/types';
import { playerName } from '../text/playerName';

export type MadnessEnforcerRoleId = 'Cerenovus' | 'Harpy' | 'Mutant' | 'Pixie';

export interface StorytellerMadnessCardSpec {
  id: string;
  enforcerRoleId: MadnessEnforcerRoleId;
  enforcerSeat?: Seat;
  targetSeat: Seat;
  madRoleId?: string;
  accusedSeat?: Seat;
  executionLimited: boolean;
  label: string;
  title: string;
  prompt: string;
  effectNote: string;
  submitLabel: string;
}

function normalizeRoleId(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  return roleById(raw)?.id ?? ROLES.find(role => role.id.toLowerCase() === raw.toLowerCase())?.id ?? raw;
}

function seatByNumber(seats: readonly Seat[], seatNumber: number): Seat | undefined {
  return seats.find(seat => seat.number === seatNumber);
}

/**
 * Derives independent storyteller madness cards following the enforcer principle:
 * each active madness-inflicting role gets its own card showing the enforcer in
 * the queue/header and the affected player inside the card.
 */
export function deriveStorytellerMadnessCards(snapshot: StorytellerSnapshot): StorytellerMadnessCardSpec[] {
  const cards: StorytellerMadnessCardSpec[] = [];
  const seats = snapshot.seats;
  const secretSeats = snapshot.secretSeats;

  const findSecretSeat = (roleId: string) => {
    const secret = secretSeats.find(item => item.trueRole?.toLowerCase() === roleId.toLowerCase());
    return secret ? seats.find(seat => seat.id === secret.id) : undefined;
  };

  // 1. Cerenovus: active brainwashed targets (untilDawn >= round)
  const cerenovusSeat = findSecretSeat('Cerenovus');
  const cerenovusByTarget = new Map<number, { roleId: string; untilDawn: number }>();
  for (const entry of snapshot.journal) {
    if (entry.event.type !== 'information.received') continue;
    const msg = entry.event.actualMessage;
    if (msg.type === 'madness' && msg.source === 'cerenovus') {
      const untilDawn = typeof msg.untilDawn === 'number' ? msg.untilDawn : entry.day + 1;
      if (untilDawn >= snapshot.round) {
        cerenovusByTarget.set(entry.event.recipientSeat, {
          roleId: normalizeRoleId(msg.role) ?? msg.role,
          untilDawn,
        });
      }
    }
  }
  for (const [targetNumber, record] of cerenovusByTarget) {
    const targetSeat = seatByNumber(seats, targetNumber);
    if (!targetSeat || !targetSeat.alive) continue;
    cards.push({
      id: `__madness:cerenovus:${targetSeat.id}`,
      enforcerRoleId: 'Cerenovus',
      enforcerSeat: cerenovusSeat,
      targetSeat,
      madRoleId: record.roleId,
      executionLimited: true,
      label: '洗脑师',
      title: `洗脑师 · ${playerName(targetSeat.number, targetSeat.name)}`,
      prompt: '记录被洗脑玩家的公开表现；若未疯狂地扮演指定角色，可触发处决裁定：',
      effectNote: '若今日已处决或白天已结束，洗脑师处决惩罚将不再触发。',
      submitLabel: '判定洗脑师疯狂效果',
    });
  }

  // 2. Harpy: latest active madnessAlignment target
  const harpySeat = findSecretSeat('Harpy');
  if (harpySeat?.alive) {
    const latestHarpy = [...snapshot.journal].reverse().find(entry =>
      entry.event.type === 'information.received' && entry.event.actualMessage.type === 'madnessAlignment',
    );
    if (latestHarpy && latestHarpy.event.type === 'information.received' && latestHarpy.event.actualMessage.type === 'madnessAlignment') {
      const targetSeat = seatByNumber(seats, latestHarpy.event.recipientSeat);
      const accusedSeat = seatByNumber(seats, latestHarpy.event.actualMessage.player.seat);
      if (targetSeat && (targetSeat.alive || accusedSeat?.alive)) {
        cards.push({
          id: `__madness:harpy:${targetSeat.id}`,
          enforcerRoleId: 'Harpy',
          enforcerSeat: harpySeat,
          targetSeat,
          accusedSeat,
          executionLimited: false,
          label: '鹰身女妖',
          title: `鹰身女妖 · ${playerName(targetSeat.number, targetSeat.name)}`,
          prompt: '记录被标记玩家的公开表现；若未疯狂指认目标为邪恶，可进入死亡裁定：',
          effectNote: '提交后将弹出死亡裁定卡，可选择 0 至 2 名被标记的存活玩家死亡。',
          submitLabel: '判定鹰身女妖疯狂效果',
        });
      }
    }
  }

  // 3. Mutant: self-madness when alive
  const mutantSeat = findSecretSeat('Mutant');
  if (mutantSeat?.alive) {
    cards.push({
      id: `__madness:mutant:${mutantSeat.id}`,
      enforcerRoleId: 'Mutant',
      enforcerSeat: mutantSeat,
      targetSeat: mutantSeat,
      executionLimited: true,
      label: '畸形秀演员',
      title: `畸形秀演员 · ${playerName(mutantSeat.number, mutantSeat.name)}`,
      prompt: '记录畸形秀演员的公开表现；若其疯狂地证明自己是外来者，可触发处决裁定：',
      effectNote: '若今日已处决或白天已结束，畸形秀演员处决惩罚将不再触发。',
      submitLabel: '判定畸形秀演员疯狂效果',
    });
  }

  // 4. Pixie: self-madness when alive
  const pixieSeat = findSecretSeat('Pixie');
  if (pixieSeat?.alive) {
    const pixieInfo = [...snapshot.journal].reverse().find(entry =>
      entry.event.type === 'information.received'
      && entry.event.recipientSeat === pixieSeat.number
      && entry.event.actualMessage.type === 'roleInPlay',
    );
    const madRoleId = pixieInfo && pixieInfo.event.type === 'information.received' && pixieInfo.event.actualMessage.type === 'roleInPlay'
      ? normalizeRoleId(pixieInfo.event.actualMessage.role)
      : undefined;
    cards.push({
      id: `__madness:pixie:${pixieSeat.id}`,
      enforcerRoleId: 'Pixie',
      enforcerSeat: pixieSeat,
      targetSeat: pixieSeat,
      madRoleId,
      executionLimited: false,
      label: '小精灵',
      title: `小精灵 · ${playerName(pixieSeat.number, pixieSeat.name)}`,
      prompt: '记录小精灵的公开表现，提前裁定其是否足够疯狂地表现为得知的镇民：',
      effectNote: '裁定结果将记录下来；当对应镇民死亡时，小精灵将据此获得其能力。',
      submitLabel: '判定小精灵疯狂效果',
    });
  }

  return cards;
}

/** Finds living Tinker seats (each gets a dedicated Tinker card). */
export function deriveLivingTinkerSeats(snapshot: StorytellerSnapshot): Seat[] {
  return snapshot.secretSeats
    .filter(secret => secret.trueRole?.toLowerCase() === 'tinker')
    .map(secret => snapshot.seats.find(seat => seat.id === secret.id))
    .filter((seat): seat is Seat => !!seat && seat.alive);
}

export function MadnessEnforcerCard({ spec, snapshot, send }: Pick<PanelProps, 'send'> & {
  spec: StorytellerMadnessCardSpec;
  snapshot: StorytellerSnapshot;
}) {
  const key = `madness-ruling:${snapshot.gameId ?? snapshot.startedAt}:${snapshot.phase}:${snapshot.round}:${spec.id}`;
  const [evidence, setEvidence] = useState('');
  const [retry, setRetry] = useState<{ id: string; text: string; intentId: string } | undefined>(() => {
    try {
      const value = JSON.parse(sessionStorage.getItem(key) ?? 'null');
      return typeof value?.id === 'string' && typeof value?.text === 'string' && typeof value?.intentId === 'string' ? value : undefined;
    } catch {
      return undefined;
    }
  });

  const enforcerRole = roleById(spec.enforcerRoleId);
  const madRole = roleById(spec.madRoleId);
  const dayExecutionClosed = spec.executionLimited && snapshot.phase === 'day' && (snapshot.executedToday === true || snapshot.dayStage === 'complete');
  const blocked = remoteWriteBlocked(snapshot) || dayExecutionClosed;

  const submit = () => {
    if (blocked) return;
    const value = retry ?? { id: spec.targetSeat.id, text: evidence.trim(), intentId: crypto.randomUUID() };
    if (!value.text) return;
    try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* Retain in-memory retry. */ }
    setRetry(value);
    send({ type: 'judgeMadness', ...value });
  };

  const sourceLine = spec.enforcerSeat
    ? `${playerName(spec.enforcerSeat.number, spec.enforcerSeat.name)} · 第 ${snapshot.round} ${snapshot.phase === 'night' ? '夜' : '天'}`
    : `第 ${snapshot.round} ${snapshot.phase === 'night' ? '夜' : '天'}`;

  const choice = <div className="game-stack">
    <div className="ruling-target-card">
      <div className="ruling-target-card__row">
        <span className="ruling-target-card__label">被施加玩家</span>
        <strong className="ruling-target-card__value">
          {playerName(spec.targetSeat.number, spec.targetSeat.name)}
          {!spec.targetSeat.alive && <span className="ruling-target-card__tag">已死</span>}
        </strong>
      </div>
      {madRole && <div className="ruling-target-card__row">
        <span className="ruling-target-card__label">{spec.enforcerRoleId === 'Pixie' ? '得知镇民' : '疯狂角色'}</span>
        <strong className="ruling-target-card__role">
          <RoleIcon role={madRole} size={22} />
          <span>{madRole.name}</span>
        </strong>
      </div>}
      {spec.accusedSeat && <div className="ruling-target-card__row">
        <span className="ruling-target-card__label">须指认邪恶</span>
        <strong className="ruling-target-card__value">
          {playerName(spec.accusedSeat.number, spec.accusedSeat.name)}
          {!spec.accusedSeat.alive && <span className="ruling-target-card__tag">已死</span>}
        </strong>
      </div>}
      {spec.enforcerRoleId === 'Mutant' && <div className="ruling-target-card__row">
        <span className="ruling-target-card__label">触发条件</span>
        <strong className="ruling-target-card__value">疯狂证明自己是外来者</strong>
      </div>}
    </div>

    {retry ? <>
      <p role="status">已提交 {playerName(spec.targetSeat.number, spec.targetSeat.name)} 的疯狂证据。如未生效可重新提交，或记录新证据。</p>
      <div className="button-row">
        <button type="button" className="button button--secondary" disabled={blocked} onClick={submit}>重新提交</button>
        <button type="button" className="button button--ghost" disabled={blocked} onClick={() => {
          setRetry(undefined);
          setEvidence('');
          try { sessionStorage.removeItem(key); } catch { /* Already cleared in state. */ }
        }}>记录新证据</button>
      </div>
    </> : <label className="game-field">
      <span>疯狂行为证据</span>
      <textarea rows={2} maxLength={4096} disabled={blocked} value={evidence}
        onChange={event => setEvidence(event.target.value)}
        placeholder="记录该玩家的公开发言或行为表现…" />
    </label>}
  </div>;

  const footer = dayExecutionClosed
    ? <p role="status" className="action-shell__status--muted">今日已处决或白天已结束，不再触发处决裁定</p>
    : retry
      ? <p role="status" className="action-shell__status--muted">已提交疯狂判定</p>
      : <button type="button" className="button button--primary button--wide" disabled={blocked || !evidence.trim()} onClick={submit}>
          {spec.submitLabel}
        </button>;

  return <ActionCardShell viewer="storyteller"
    header={<div className="action-shell__role">
      <ActionIcon roleId={spec.enforcerRoleId} size={56} />
      <div className="action-shell__identity">
        <h3>{enforcerRole?.name ?? spec.label}</h3>
        <span className="action-shell__source">{sourceLine}</span>
      </div>
    </div>}
    prompt={spec.prompt}
    choice={choice}
    hasEffects={false}
    effects={<p className="muted">{spec.effectNote}</p>}
    footer={footer} />;
}

export function TinkerRulingCard({ seat, snapshot, send, confirm }: Pick<PanelProps, 'send'> & {
  seat: Seat;
  snapshot: StorytellerSnapshot;
  confirm: AskConfirm;
}) {
  const blocked = remoteWriteBlocked(snapshot) || !seat.alive;
  const label = playerName(seat.number, seat.name);

  function ruleDeath() {
    if (blocked) return;
    confirm('裁定修补匠死亡', `确认让修补匠（${label}）立即死亡？死亡及其引发的角色效果将按规则自动结算。`, () => {
      send({ type: 'storytellerKill', id: seat.id });
    });
  }

  return <ActionCardShell viewer="storyteller"
    header={<div className="action-shell__role">
      <ActionIcon roleId="Tinker" size={56} />
      <div className="action-shell__identity">
        <h3>修补匠</h3>
        <span className="action-shell__source">{label} · 随时可能死亡</span>
      </div>
    </div>}
    prompt="你可以随时裁定修补匠死亡；死亡及其引发的角色效果将按规则自动结算："
    choice={<div className="ruling-target-card">
      <div className="ruling-target-card__row">
        <span className="ruling-target-card__label">目标玩家</span>
        <strong className="ruling-target-card__value">{label}</strong>
      </div>
      <div className="ruling-target-card__row">
        <span className="ruling-target-card__label">当前状态</span>
        <strong className="ruling-target-card__value">{seat.alive ? '存活 · 可随时裁定死亡' : '已死亡'}</strong>
      </div>
    </div>}
    hasEffects={false}
    effects={<p className="muted">修补匠死亡后，此常驻卡片将自动移除。</p>}
    footer={<button type="button" className="button button--danger button--wide" disabled={blocked} onClick={ruleDeath}>裁定修补匠死亡</button>} />;
}
