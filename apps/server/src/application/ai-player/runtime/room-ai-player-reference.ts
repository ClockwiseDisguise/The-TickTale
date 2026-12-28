import { journalRoleName } from '@ticktale/characters/journal-text';
import { STORYTELLER_SEAT } from '@ticktale/core';
import { alchemistReceipt, renderInformation } from '@ticktale/characters/reference';
import type { GameDto, JournalPageDto, SnapshotDto } from '@ticktale/protocol';
import type { AuthorizedSeatEvent } from '@ticktale/communication';
import { playerPublicRoleCards } from './player-content.js';

type JournalEntry = JournalPageDto['entries'][number];
type PublicClaim = Extract<JournalEntry['event'], { type: 'public.claim' }>['claim'];

/** Use exact registry IDs from the public script, including IDs without a catalogue entry. */
export function playerScriptRoleIds(snapshot: Pick<SnapshotDto, 'setup'>): readonly string[] {
  return [...(snapshot.setup.script?.roles ?? [])];
}

export function playerScriptRoles(snapshot: Pick<SnapshotDto, 'setup'>) {
  return playerPublicRoleCards(playerScriptRoleIds(snapshot));
}

/** Project only the recipient's own choice or delivered message, without journal metadata. */
export function personalReceipt(event: JournalEntry['event'], seat: number): string | undefined {
  switch (event.type) {
    case 'information.received': {
      if (event.recipientSeat !== seat) return undefined;
      const message = event.actualMessage;
      if (event.displayRole?.toLowerCase() === 'alchemist' && message.type === 'roleInPlay') {
        return alchemistReceipt(message.role) + '。';
      }
      const role = event.displayRole ? journalRoleName(event.displayRole) : '';
      return `${role ? `我当时是${role}，` : ''}收到${event.channel === 'setup' ? '设置' : '能力'}信息：${renderInformation(message)}`;
    }
    case 'choice.made': {
      if (event.chooserSeat !== seat) return undefined;
      const target = 'seats' in event.selection
        ? event.selection.seats.map(s => `${s}号`).join('、') || '无玩家'
        : [event.selection.role, ...event.selection.additionalRoles ?? []].map(id => journalRoleName(id)).join('、');
      return `${event.choiceContext ? event.choiceContext + ' · ' : ''}我以${journalRoleName(event.displayRole)}身份选择${target}。`;
    }
    case 'choice.passed':
      return event.chooserSeat === seat ? `我以${journalRoleName(event.displayRole)}身份放弃选择${event.choiceKind === 'player' ? '玩家' : '角色'}。` : undefined;
    case 'group-choice.resolved':
      return event.seat === seat ? `我的群体选择：${event.optionLabel ?? event.value ?? '未选择'}。` : undefined;
    case 'grimoire.display':
      return event.recipientSeat === seat ? {
        authorized: '魔典展示已获批准，等待主动查看。', opened: '已打开魔典。',
        collapsed: '已收起魔典，可在授权期间再次查看。', ended: '本次魔典展示已结束。',
      }[event.state] : undefined;
    default: return undefined;
  }
}

export function summarizePublicClaim(
  seat: number,
  claim: PublicClaim,
  seatName: (seat: number) => string,
): { eventText: string; flag?: string } | undefined {
  const actor = seatName(seat);
  switch (claim.type) {
    case 'slayer':
      return { eventText: `${actor}公开发动猎手能力，目标${seatName(claim.target)}`, flag: 'used_slayer' };
    case 'moonchild':
      return { eventText: `${actor}以月之子身份公开选择${seatName(claim.target)}`, flag: 'used_moonchild' };
    case 'statement':
      return { eventText: `${actor}公开声明：${claim.text}` };
    case 'teamGuess':
      return { eventText: `${actor}公开猜测阵营：${claim.guesses.map(g => `${seatName(g.target.seat)}=${g.team === 'demon' ? '恶魔' : '爪牙'}`).join('、')}` };
    case 'roleGuess':
      return { eventText: `${actor}公开猜测角色：${claim.guesses.map(g => `${seatName(g.target.seat)}=${journalRoleName(g.role)}`).join('、')}` };
    case 'custom':
      if (claim.tag === 'goblin') return { eventText: `${actor}公开宣称自己是哥布林`, flag: 'claimed_goblin' };
      if (claim.tag === 'gossip') return { eventText: `${actor}公开造谣${claim.text ? `：${claim.text}` : ''}`, flag: 'used_gossip' };
      if (claim.tag === 'klutz' && claim.text) return { eventText: `${actor}以呆瓜身份公开选择${claim.text}号`, flag: 'used_klutz' };
      if (claim.tag === 'psychopath' && claim.text) return { eventText: `${actor}以精神病患者身份选择杀害${claim.text}号`, flag: 'used_psychopath' };
      if (claim.tag === 'cultleader') return { eventText: `${actor}以异教领袖身份邀请加入教派`, flag: 'used_cultleader' };
      if (claim.tag === 'geling') return { eventText: `${actor}以歌伶身份邀请观看演出`, flag: 'used_geling' };
      return { eventText: `${actor}公开声明(${claim.tag})${claim.text ? `：${claim.text}` : ''}` };
  }
}

export const seatName = (s: number) => s === STORYTELLER_SEAT ? '说书人' : `${s}号`;

export function ownPublicAction(entry: JournalEntry, seat: number): string | undefined {
  const { event } = entry;
  switch (event.type) {
    case 'nomination.made':
      return event.nominator === seat ? `我提名了${seatName(event.nominee)}。` : undefined;
    case 'public.claim': {
      if (event.seat !== seat) return undefined;
      const summary = summarizePublicClaim(seat, event.claim, seatName);
      return summary ? `我：${summary.eventText}` : undefined;
    }
    case 'declaration.resolved':
      return event.actor === seat
        ? `我发动公开能力目标${event.target}号，结果：${event.died ? '目标死亡' : '无事发生'}。`
        : undefined;
    case 'vote.cast': {
      const cast = event.casts.find(c => c.voter === seat);
      if (!cast) return undefined;
      return `我对${seatName(event.nominee)}的投票：${cast.inFavor ? '举手赞成' : '未举手'}${cast.deadVoteConsumed ? '（消耗亡者票）' : ''}。`;
    }
    default: return undefined;
  }
}

export function acceptedVoteText({ nominator, nominee, raised, useDeadVote, votes }: Extract<AuthorizedSeatEvent, { kind: 'vote' }>): string {
  return `我对${nominator}号提名${seatName(nominee)}的投票：${raised ? '举手' : '未举手'}${votes !== undefined && votes > 1 ? '（' + votes + '票）' : ''}${useDeadVote ? '，确认使用死亡票' : ''}。`;
}

export function acceptedRoleActionText({ roleId, state }: Extract<AuthorizedSeatEvent, { kind: 'role-action' }>): string {
  return `我的${journalRoleName(roleId)}操作：${state === 'received' ? '已收到本次操作的信息' : '本次操作已结束'}。`;
}

export const phaseKey = (game: GameDto) => JSON.stringify([game.id, game.lifecycle, game.dayNumber, game.phase, game.dayStage ?? null]);
export const running = (snapshot: SnapshotDto | undefined): snapshot is SnapshotDto & { game: GameDto & { self: NonNullable<GameDto['self']> } } =>
  snapshot?.room.status === 'playing' && !!snapshot.game?.self && (snapshot.game.lifecycle === 'running'
    || (snapshot.game.lifecycle === 'ready' && snapshot.game.busy && snapshot.game.operation === 'enterNight'));
export const optionalWindow = (game: GameDto) => game.phase === 'day' && !game.busy && !game.pendingNomination && !game.voting && !game.pendingDeclaration && !game.pendingDeclarationReview;
