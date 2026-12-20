import { ROLES, roleById } from '../../../shared/roles/catalog';
import { ActionCardShell } from '../actions/ActionCardShell';
import { formatActionCopy } from '../actions/actionCopy';
import { remoteWriteBlocked, type Seat, type StorytellerSnapshot } from '../model';
import { ActionIcon } from '../night/ActionIcon';
import { ChoiceResultCard } from '../night/NightInformation';
import type { AskConfirm, PanelProps } from '../panels/types';
import { playerName } from '../text/playerName';
import { useDaySubmission } from './useDaySubmission';

export type MadnessEnforcerRoleId = 'Cerenovus' | 'Harpy' | 'Mutant' | 'Pixie' | 'Bianlianshi';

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
      prompt: `${targetSeat.number} 号今天有没有努力让大家相信自己是${roleById(record.roleId)?.name ?? '指定的角色'}？`,
      submitLabel: '裁定是否处决',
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
      const accused = latestHarpy.event.actualMessage.player.seat;
      const accusedSeat = seatByNumber(seats, accused);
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
          prompt: `${targetSeat.number} 号今天有没有努力让大家相信 ${accused} 号是邪恶的？`,
          submitLabel: '裁定是否有人死亡',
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
      prompt: `${mutantSeat.number} 号今天有没有努力让大家相信自己是外来者？`,
      submitLabel: '裁定是否处决',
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
      prompt: `${pixieSeat.number} 号有没有努力让大家相信自己是${roleById(madRoleId)?.name ?? '得知的那名镇民'}？`,
      submitLabel: '判定小精灵的表现',
    });
  }

  const face = findSecretSeat('Bianlianshi');
  if (face?.alive && snapshot.phase === 'day' && snapshot.dayStage !== 'complete') {
    cards.push({
      id: `__madness:bianlianshi:${face.id}`,
      enforcerRoleId: 'Bianlianshi', enforcerSeat: face, targetSeat: face, executionLimited: false,
      label: '变脸师', title: `变脸师 · ${playerName(face.number, face.name)}`,
      prompt: '只考虑今天的发言。可以授予尚未获得过的善良角色能力，也可以放弃。',
      submitLabel: '判定变脸师的表现',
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

type MadnessProps = Pick<PanelProps, 'send'> & {
  spec: StorytellerMadnessCardSpec;
  snapshot: StorytellerSnapshot;
};

export function MadnessEnforcerCard(props: MadnessProps) {
  const { spec, snapshot } = props;
  const key = `madness-ruling:${snapshot.gameId ?? snapshot.startedAt}:${snapshot.phase}:${snapshot.round}:${spec.id}`;
  return <MadnessRuling key={key} storageKey={key} {...props} />;
}

function MadnessRuling({ spec, snapshot, send, storageKey }: MadnessProps & { storageKey: string }) {
  const submission = useDaySubmission(storageKey, snapshot, value => {
    if (!value || typeof value !== 'object' || !('id' in value) || value.id !== spec.targetSeat.id
      || !('intentId' in value) || typeof value.intentId !== 'string') return;
    return { id: value.id, intentId: value.intentId,
      ...('text' in value && typeof value.text === 'string' ? { text: value.text } : {}) };
  });

  const enforcerRole = roleById(spec.enforcerRoleId);
  const dayExecutionClosed = spec.executionLimited && snapshot.phase === 'day' && (snapshot.executedToday === true || snapshot.dayStage === 'complete');
  const blocked = remoteWriteBlocked(snapshot) || dayExecutionClosed;

  const submit = (retry = false) => {
    if (blocked) return;
    const value = retry && submission.payload ? submission.payload : { id: spec.targetSeat.id, intentId: crypto.randomUUID() };
    submission.submit(value, () => send({ type: 'judgeMadness', ...value }));
  };

  const sourceLine = spec.enforcerSeat
    ? `${playerName(spec.enforcerSeat.number, spec.enforcerSeat.name)} · 第 ${snapshot.round} ${snapshot.phase === 'night' ? '夜' : '天'}`
    : `第 ${snapshot.round} ${snapshot.phase === 'night' ? '夜' : '天'}`;

  const choice = <ChoiceResultCard label="能力选择的对象" seats={snapshot.seats}
    playerIds={spec.accusedSeat ? [spec.targetSeat.id, spec.accusedSeat.id] : [spec.targetSeat.id]}
    playerLabels={spec.accusedSeat ? ['指认者', '被指认者'] : undefined}
    roleIds={spec.madRoleId ? [spec.madRoleId] : []} />;

  const source = snapshot.secretSeats.find(seat => seat.id === spec.enforcerSeat?.id);
  const state = source?.poisoned ? '中毒' : source?.drunk ? '醉酒' : undefined;
  const effect = state && !dayExecutionClosed && spec.enforcerRoleId !== 'Pixie' && spec.enforcerRoleId !== 'Bianlianshi'
    ? spec.executionLimited ? `${spec.label}${state}，${spec.targetSeat.number} 号不会因此被处决。`
      : `鹰身女妖${state}，这次指认不会导致玩家死亡。`
    : undefined;

  const footer = dayExecutionClosed
    ? <p role="status" className="action-shell__status--muted">{snapshot.executedToday ? '今天已经处决过玩家' : '今天的处决已结束'}</p>
    : <div className="action-shell__footer-actions">
        {submission.failed && <button type="button" className="button button--secondary" disabled={blocked} onClick={() => submit(true)}>重新提交</button>}
        <button type="button" className="button button--primary" disabled={blocked} onClick={() => submit()}>
          {submission.payload ? '再次判定' : spec.submitLabel}
        </button>
      </div>;

  return <ActionCardShell viewer="storyteller" abilityRoleId={spec.enforcerRoleId}
    header={<div className="action-shell__role">
      <ActionIcon roleId={spec.enforcerRoleId} size={56} />
      <div className="action-shell__identity">
        <h3>{enforcerRole?.name ?? spec.label}</h3>
        <span className="action-shell__source">{sourceLine}</span>
      </div>
    </div>}
    prompt={spec.prompt}
    choice={choice}
    hasEffects={!!effect}
    effects={<p>{effect ?? formatActionCopy('host.no.effects')}</p>}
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
    confirm('裁定修补匠死亡', `确认让修补匠（${label}）立即死亡？`, () => {
      send({ type: 'storytellerKill', id: seat.id });
    });
  }

  return <ActionCardShell viewer="storyteller" abilityRoleId="Tinker"
    header={<div className="action-shell__role">
      <ActionIcon roleId="Tinker" size={56} />
      <div className="action-shell__identity">
        <h3>修补匠</h3>
        <span className="action-shell__source">{label} · 第 {snapshot.round} 天</span>
      </div>
    </div>}
    prompt={`现在要让 ${seat.number} 号死亡吗？`}
    choice={<ChoiceResultCard label="修补匠" seats={snapshot.seats} playerIds={[seat.id]} roleIds={[]} />}
    hasEffects={false}
    effects={<p>{formatActionCopy('host.no.effects')}</p>}
    footer={<button type="button" className="button button--danger button--wide" disabled={blocked} onClick={ruleDeath}>裁定修补匠死亡</button>} />;
}
