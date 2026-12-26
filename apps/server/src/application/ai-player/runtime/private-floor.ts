import { publicRoleDescription } from '@ticktale/content/roles';
import type { GameDto } from '@ticktale/protocol';
import type { PlayerTiming } from './player-timing.js';
import type { RoomAiBudget } from './room-ai-budget.js';
import type { ActiveSeat, RoomAiChannels, RoomSpeechSeat, SpeechQueue } from './room-ai-channels.js';
import { chatDiscussionWindow } from './room-ai-speech-scheduler.js';
import type { SpeechCompletion } from './speech-types.js';

const alive = (game: GameDto, seat: number) => game.players.some(row => row.seat === seat && row.alive);
const key = (day: number, a: string, b: string) => JSON.stringify([day, ...[a, b].sort()]);
const firstNightRoles = new Set(['washerwoman', 'investigator', 'librarian', 'grandmother']);

// Only the speaker's own delivered information and selections can supply a missing intent.
function informationLead({ seat, snapshot: { game } }: ActiveSeat) {
  const { role, seat: me } = game.self;
  if (!role) return;
  if (role === 'empath') {
    const others = game.players.filter(row => row.alive && row.seat !== me).map(row => row.seat).sort((a, b) => a - b);
    const target = others.find(n => n > me) ?? others[0];
    if (target) return { target, topic: '找相邻存活玩家核对昨晚的信息，先听对方的说法' };
  } else if (role === 'fortuneteller' || role === 'dreamer') {
    const targets = seat.facts().actions.findLast(row => row.phase === 'night' && row.abilityRole === role)?.targetSeats;
    const target = targets?.find(n => n !== me && alive(game, n));
    if (target) return { target, topic: '向昨晚选中的玩家核对身份范围，判断查验结果是否可信' };
  } else if (firstNightRoles.has(role)) {
    for (const row of seat.facts().information) {
      if (row.recognition || row.phase !== 'night' || row.day > 1) continue;
      for (const match of row.text.matchAll(/(?<!\d)(\d+)号/gu)) {
        const target = Number(match[1]);
        if (target !== me && alive(game, target)) return { target, topic: '向首夜信息指向的玩家核对角色线索，别先泄露另一位的身份' };
      }
    }
  }
}

function authorized(game: GameDto, player: string) {
  return game.players.length >= 7 && game.self?.alignment === 'evil' &&
    !!game.evilChat?.members.some(member => member.accountId === player)
    && game.evilChat.members.length > 1;
}

function needsHuddle({ snapshot: { game, room } }: ActiveSeat) {
  if (game.dayNumber === 1 || game.players.filter(row => row.alive).length <= 5) return true;
  const dawn = game.dawn;
  return dawn?.day === game.dayNumber && room.members.some(member => member.seat !== null &&
    member.seat !== game.self.seat && dawn.deaths.includes(member.seat!) &&
    game.evilChat?.members.some(peer => peer.accountId === member.accountId));
}

export function createPrivateFloor(options: {
  seats: ReadonlyMap<string, RoomSpeechSeat>;
  budget: RoomAiBudget;
  now: () => number;
  timing: PlayerTiming;
}, channels: RoomAiChannels, queue: Pick<SpeechQueue, 'cancel'>) {
  const { seats, now, timing, budget } = options;
  const started = new Map<number, number>();
  const discussed = new Set<string>();
  const inferredDays = new Set<number>();
  const inferredSeats = new Set<string>();
  const humanActivity = new Map<string, number>();
  const invited = new Map<string, number>();
  let lastHumanWhisper = -Infinity;
  let humanPending: { id: string; sender: string; recipient: string; day: number } | undefined;
  let lastDirect = -Infinity;
  const huddled = new Set<number>();
  let huddle: { day: number; opener: string; requestId?: string; confirm?: boolean } | undefined;

  function scheduleHuddle(entries: ActiveSeat[], day: number, elapsed: number) {
    const confirm = huddle?.day === day && huddle.confirm;
    if (!confirm && (huddled.has(day) || elapsed < 20_000 || (day === 1 && elapsed > 40_000))) return false;
    const candidates = entries.filter(entry => {
      const { game } = entry.snapshot;
      return authorized(game, entry.seat.actor.id) && alive(game, game.self.seat)
        && (confirm ? entry.seat.actor.id !== huddle!.opener &&
          game.evilChat!.members.some(row => row.accountId === huddle!.opener) : needsHuddle(entry));
    });
    const demon = (entry: ActiveSeat) => publicRoleDescription(entry.snapshot.game.self.role ?? '')?.category === 'demon';
    const selected = candidates.find(demon) ?? candidates.find(entry => entry.seat.turns.canStartOptional());
    if (!selected || !selected.seat.turns.canStartOptional() || budget.availableOptionalSlots() === 0) return false;
    const player = selected.seat.actor.id;
    const group = selected.snapshot.game.evilChat!;
    const topic = confirm ? '只用一句话确认刚才的分工，避免和队友撞身份。'
      : day > 1 ? '商量今天的票型或今晚的目标，给队友一个明确建议。'
      : demon(selected) ? '按自己正式收到的三个不在场伪装角色给队友分配身份，没收到就别编，先对齐口径。'
      : '向队友核对伪装分配，避免撞身份。';
    const id = channels.schedule(selected, JSON.stringify(['huddle', day, !!confirm]),
      { kind: 'speech', channel: 'evil', trigger: confirm ? 'reply' : 'proactive',
        prompt: `仅在邪恶频道说一句20～40字。成员：${group.members.map(m => m.displayName).join('、')}。${topic}` },
      { channel: 'evil' }, 'ai-private-chat',
      { eligible: game => chatDiscussionWindow(game) && authorized(game, player) && alive(game, selected.snapshot.game.self.seat) });
    if (!id) return false;
    huddled.add(day);
    huddle = { day, opener: confirm ? huddle!.opener : player, requestId: id };
    return true;
  }

  function quiet(id: string) {
    return now() - (humanActivity.get(id) ?? -Infinity) >= 8_000;
  }

  function offer(entry: ActiveSeat, target: number, topic: string) {
    const { seat, snapshot: { game, room } } = entry;
    const day = game.dayNumber;
    const peer = room.members.find(row => row.seat === target);
    if (!peer || target === game.self.seat || !topic.trim() || !alive(game, target)) return false;
    const pair = key(day, seat.actor.id, peer.accountId);
    if (discussed.has(pair)) return false;
    if (!peer.ai && (humanPending || now() - lastHumanWhisper < 75_000 || !quiet(peer.accountId)
      || (invited.get(JSON.stringify([day, peer.accountId])) ?? 0) >= 2)) return false;
    if (peer.ai && channels.active(seats.get(peer.accountId))?.snapshot.game.dayNumber !== day) return false;
    const id = channels.schedule(entry, JSON.stringify(['whisper', day, target]),
      { kind: 'speech', channel: 'direct', trigger: 'proactive', to: target,
        prompt: `私聊${target}号，只发一条短消息。按你的私聊计划核实或沟通：${topic}` },
      { channel: 'direct', peerAccountId: peer.accountId }, peer.ai ? 'ai-private-chat' : 'human-private-chat', {
        eligible: current => chatDiscussionWindow(current) && alive(current, game.self.seat) && alive(current, target),
        readyToPublish: () => !!peer.ai || quiet(peer.accountId),
      });
    if (!id) return false;
    discussed.add(pair);
    lastDirect = now();
    if (!peer.ai) humanPending = { id, day, sender: seat.actor.id, recipient: peer.accountId };
    return true;
  }

  function tick(canWhisper: boolean) {
    const active = [...seats.values()].flatMap(seat => channels.active(seat) ?? []);
    const day = Math.max(0, ...active.map(row => row.snapshot.game.dayNumber));
    const entries = active.filter(row => row.snapshot.game.dayNumber === day && chatDiscussionWindow(row.snapshot.game));
    if (!entries.length) return;
    if (!started.has(day)) started.set(day, now());
    const elapsed = now() - started.get(day)!;
    if (scheduleHuddle(entries, day, elapsed)) return;
    if (!canWhisper || elapsed < timing.directStartDelayMs || now() - lastDirect < timing.directOpenGapMs ||
      !budget.canOpenWhisper(day) || !budget.canAdmitWhisper()) return;
    const available = entries.filter(row => alive(row.snapshot.game, row.snapshot.game.self.seat) && row.seat.turns.canStartOptional());
    for (const entry of available) {
      const intent = entry.seat.turns.read().state.strategy.whisperIntent;
      if (intent?.day === day && offer(entry, intent.target, intent.topic)) return;
    }
    if (day > 2 || inferredDays.has(day)) return;
    for (const entry of available) {
      const actor = entry.seat.actor.id;
      if (inferredSeats.has(actor) || entry.seat.turns.read().state.strategy.whisperIntent?.day === day) continue;
      const lead = informationLead(entry);
      if (lead && offer(entry, lead.target, lead.topic)) {
        inferredDays.add(day);
        inferredSeats.add(actor);
        return;
      }
    }
  }

  return {
    tick,
    noteHuman(id: string) { humanActivity.set(id, now()); },
    noteDirect(day: number, sender: string, recipient: string) {
      discussed.add(key(day, sender, recipient));
      if (humanPending?.recipient === sender && humanPending.sender === recipient) queue.cancel(humanPending.id, 'human_interrupt');
    },
    noteEvil(day: number) {
      huddled.add(day);
      if (huddle?.day !== day) return;
      if (huddle.requestId) queue.cancel(huddle.requestId, 'human_interrupt');
      huddle = undefined;
    },
    complete(event: SpeechCompletion) {
      if (humanPending?.id === event.requestId) {
        if (event.kind === 'speech-ready') {
          const key = JSON.stringify([humanPending.day, humanPending.recipient]);
          invited.set(key, (invited.get(key) ?? 0) + 1);
          lastHumanWhisper = now();
        }
        humanPending = undefined;
      }
      if (huddle?.requestId === event.requestId) {
        huddle = event.kind === 'speech-ready' && event.task.trigger === 'proactive'
          ? { day: huddle.day, opener: huddle.opener, confirm: true } : undefined;
      }
    },
  };
}
