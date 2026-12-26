import type { GameDto, JournalPageDto } from '../../../../packages/protocol/src/index.js';
import type { AiTurnAuditEvent } from '../../../../apps/server/src/application/ai-player/runtime/turn-audit.js';

type Entry = JournalPageDto['entries'][number];
type Stamp = { atMs: number; day: number; phase: GameDto['phase'] };
type RoleEvent = Extract<Entry['event'], { type: 'identity.changed' | 'alignment.changed' | 'life.changed' | 'status.changed' }>;
type Vote = { atMs: number; day: number; voteId: string; nominator: number; nominee: number };
type RoleHistoryRow = Stamp & { players: GameDto['players']; stage?: GameDto['dayStage'] };

export interface HumanVote extends Vote {
  seat: number;
  orderIndex: number;
  raised: boolean;
  useDeadVote: boolean;
  submitted: boolean;
  fallback: boolean;
  finishedAtMs?: number;
}

// In some snapshots dayStage still says chat during night setup.
export function canOpenHumanChat(view: Pick<GameDto, 'phase' | 'dayStage'>, publicCount: number, elapsedMs: number) {
  return view.phase === 'day' && view.dayStage === 'chat' && (publicCount >= 2 || elapsedMs > 18_000);
}

export function mentionsSeat(text: string, seat: number) {
  return new RegExp('(?<!\\d)' + seat + '\\s*号|@\\s*' + seat + '(?!\\d)', 'u').test(text.normalize('NFKC'));
}

export function usageOf(raw?: {
  prompt_tokens?: number; completion_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number }; prompt_cache_hit_tokens?: number;
} | null) {
  const inputTokens = raw?.prompt_tokens;
  const outputTokens = raw?.completion_tokens;
  if (!inputTokens || !Number.isSafeInteger(inputTokens) || inputTokens < 0
    || outputTokens == null || !Number.isSafeInteger(outputTokens) || outputTokens < 0) return null;
  const cached = raw?.prompt_tokens_details?.cached_tokens ?? raw?.prompt_cache_hit_tokens;
  const cachedInputTokens = cached != null && Number.isSafeInteger(cached) && cached >= 0 && cached <= inputTokens
    ? cached : null;
  return { inputTokens, outputTokens, cachedInputTokens };
}

// The unseated in-memory observer is the only consumer of the truth projection.
// Never feed these records back into either the player or the simulated human.
export function createCollector(now: () => number, startWall: number) {
  const at = () => now() - startWall;
  const audit: (AiTurnAuditEvent & { atMs: number })[] = [];
  const roleHistory: RoleHistoryRow[] = [];
  const roleEvents: (RoleEvent & Stamp & { seq: number })[] = [];
  const twinPairs: (Stamp & { seq: number; evilSeat: number; goodSeat: number })[] = [];
  const voteStarts: (Vote & { order: number[]; threshold?: number; cursor: number; deadlineMs: number })[] = [];
  const voteCursors: (Vote & { cursor: number; deadlineMs: number; ballots: NonNullable<GameDto['voting']>['ballots'] })[] = [];
  const humanVotes: HumanVote[] = [];
  const courtEvents: (Stamp & Pick<Entry, 'seq' | 'event'>)[] = [];
  let lastPlayers = '';
  let lastSeq = 0;
  let recognition: { from: number; to: number; day: number; phase: string } | undefined;

  function trace(event: AiTurnAuditEvent) {
    audit.push({ ...event, atMs: at() });
  }

  function observe(view: GameDto) {
    const { players, dayNumber: day, phase, dayStage: stage, voting } = view;
    const atMs = at();
    if (players.length && players.every(player => player.role && player.alignment)) {
      const signature = JSON.stringify(players);
      if (signature !== lastPlayers) {
        lastPlayers = signature;
        roleHistory.push({ atMs, day, phase, stage, players });
      }
    }
    if (!voting) return;
    const { id: voteId, cursor, nominator, nominee, threshold, deadline, order, ballots } = voting;
    const vote = { atMs, day, voteId, cursor, nominator, nominee, deadlineMs: deadline - startWall };
    if (voteStarts.at(-1)?.voteId !== voteId) voteStarts.push({ ...vote, threshold, order });
    const prev = voteCursors.at(-1);
    if (!prev || prev.voteId !== voteId || prev.cursor !== cursor || prev.deadlineMs !== vote.deadlineMs) {
      voteCursors.push({ ...vote, ballots });
    }
  }

  function journal({ day, phase, seq, event }: Entry) {
    // The truth stream is replayed when the journal epoch changes on reveal.
    if (seq <= lastSeq) return;
    lastSeq = seq;
    const stamp = { atMs: at(), day, phase, seq };
    switch (event.type) {
      case 'identity.changed': case 'alignment.changed': case 'life.changed': case 'status.changed':
        roleEvents.push({ ...stamp, ...event });
        break;
      case 'nomination.made': case 'vote.cast': case 'vote.handsShown': case 'vote.settled':
      case 'vote.completed': case 'execution.resolved':
        courtEvents.push({ ...stamp, event });
        break;
      case 'information.received': {
        const msg = event.actualMessage;
        if (msg.type !== 'playerRole') return;
        // Cross-check both directions of twin recognition, not a public claim or a single reading.
        const from = event.recipientSeat, to = msg.player.seat;
        if (msg.role === 'eviltwin' && recognition?.from === to && recognition.to === from
          && recognition.day === day && recognition.phase === phase) {
          twinPairs.push({ ...stamp, evilSeat: to, goodSeat: from });
        }
        recognition = { from, to, day, phase };
        break;
      }
    }
  }

  return { trace, observe, journal, data: { startWall, audit, roleHistory, roleEvents, twinPairs, voteStarts,
    voteCursors, humanVotes, courtEvents } };
}
