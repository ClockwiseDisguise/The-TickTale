import { useEffect, useState } from 'react';
import { Megaphone, MessageCircle } from 'lucide-react';
import { publicRoleDescription } from '@ticktale/content/roles';
import type { GameDto } from '@ticktale/protocol';
import { useLive } from '../../single-player/live-storytelling/context';
import { isStoryteller, remoteWriteBlocked, type DayClaimCommand, type RoomSnapshot } from '../model';
import type { PanelProps } from '../panels/types';
import { playerName } from '../text/playerName';
import { dayCommand } from './dayCommand';
import { unavailableReason } from './declarations';
import { dayBlocked, useLiveDay } from './LiveDayProvider';
import { knownSeatRole } from '../adapter/knownExtraAbilities';
import { roleById } from '../../../shared/roles/catalog';
import { DayAbilityCard, dayRole, seatDayAbilityKinds, type DayAbilityKind } from './DayAbilityCard';
import { isPrivateVisit } from './PrivateVisit';
import { PublicClaimModal, scriptPublicClaimRoles } from './PublicClaimModal';

function options(snapshot: RoomSnapshot, self: NonNullable<GameDto['self']>) {
  const seat = snapshot.seats.find(item => item.number === self.seat);
  if (!seat?.playerId) return [];
  const inherited = self.role === 'hermit' ? (snapshot.script?.roles ?? []).filter(id =>
    id !== 'Hermit' && id !== 'Drunk' && roleById(id)?.category === 'outsider') : [];
  const actor: RoomSnapshot = {
    ...snapshot, selfSeatId: seat.id, myAction: undefined, actionHistory: [], nightInformation: [],
    dayAbilities: self.dayAbilities, usedDeclarationsToday: self.usedDeclarationsToday,
    completedDeclarationIntents: self.completedDeclarationIntents,
    myRole: knownSeatRole(self, snapshot.journal, id => publicRoleDescription(id)?.id ?? id, inherited),
  };
  // Bluff eligibility comes from the script. Only the actor's own knowledge creates shortcuts and visits.
  const claims = scriptPublicClaimRoles(actor).some(role => !unavailableReason(actor, role, true));
  const kinds = seatDayAbilityKinds(actor);
  return [{ actor, seat, kinds, visits: kinds.filter(isPrivateVisit), claims }];
}

export function useLiveInitiatives(snapshot: RoomSnapshot) {
  const live = useLive();
  const game = live?.state.snapshot.game;
  const available = game && isStoryteller(snapshot) && !live.isShielded() && !dayBlocked(game) && snapshot.phase === 'day' && snapshot.dayStage === game.dayStage
    && (!game.voting || game.voting.cursor < game.voting.order.length);
  return available ? live.state.liveDay?.flatMap(({ self }) => options(snapshot, self)) ?? [] : [];
}

type SeatOptions = ReturnType<typeof options>[number];
export type LiveDayCard = { id: string; kind: 'initiative'; source: SeatOptions; ability: DayAbilityKind };

export function liveDayGroups(choices: SeatOptions[]) {
  return choices.flatMap(source => source.kinds.map(ability => {
    const roleId = dayRole(ability);
    const label = roleById(roleId)?.name ?? roleId;
    const id = `live-day:${source.seat.number}:${ability}`;
    return {
      id, label, seatNumber: source.seat.number, roleId, isStatic: true,
      title: playerName(source.seat.number, source.seat.name) + ' · ' + label + (isPrivateVisit(ability) ? '私访' : ''),
      cards: [{ id, kind: 'initiative' as const, source, ability }],
    };
  }));
}

function useRecording(source?: SeatOptions, recorded?: () => void) {
  const day = useLiveDay();
  const [error, setError] = useState('');
  useEffect(() => { setError(''); }, [source?.seat.id]);
  const send = (command: DayClaimCommand) => {
    if (!source || !day || day.busy || remoteWriteBlocked(source.actor)) return false;
    setError('');
    const backendRole = (id: string) => source.actor.roles.find(role =>
      role.icon === id || role.id === id || publicRoleDescription(role.id)?.id === id)?.id ?? id;
    day.submit(source.seat.number, dayCommand(command, backendRole))
      .then(recorded)
      .catch(cause => setError(cause instanceof Error ? cause.message : '记录失败，请重试。'));
    // Keep the draft until the authoritative seat snapshot updates.
    return false;
  };
  return { send, recording: { busy: !day || day.busy, error, name: source ? playerName(source.seat.number, source.seat.name) : '' } };
}

export function LiveDayAbility({ item, begin }: { item: LiveDayCard; begin: PanelProps['begin'] }) {
  const { source, ability } = item;
  const props = useRecording(source);
  return <DayAbilityCard {...props} snapshot={source.actor} kind={ability} begin={begin} />;
}

export function LiveInitiative({ snapshot, begin, choices }: Pick<PanelProps, 'snapshot' | 'begin'> & { choices: SeatOptions[] }) {
  const live = useLive();
  const day = useLiveDay();
  const game = live?.state.snapshot.game;
  const [privateVisit, setPrivateVisit] = useState(false);
  const [speaker, setSpeaker] = useState('');
  const selected = choices.find(item => item.seat.id === speaker && (privateVisit ? item.visits.length : item.claims));
  const { recording, send } = useRecording(selected, () => setSpeaker(''));
  useEffect(() => { if (speaker && !selected) setSpeaker(''); }, [speaker, selected]);
  if (!live || !day || !choices.length) return null;

  function trigger(visit: boolean) {
    const eligible = choices.filter(item => visit ? item.visits.length : item.claims).map(item => item.seat.id);
    if (!eligible.length) return null;
    return <button type="button" className="live-tool" disabled={day!.busy || remoteWriteBlocked(snapshot)}
      onClick={event => begin({
        kind: 'players', title: visit ? '选择私访玩家' : '选择声明玩家', showAvatars: true, finishOnPick: true, count: 1,
        eligible, trigger: event.currentTarget,
        complete: ([id]) => { if (id) { setPrivateVisit(visit); setSpeaker(id); } },
      })}>{visit ? <><MessageCircle size={16} />私访</> : <><Megaphone size={16} />{game?.voting ? '插入声明' : '公开声明'}</>}</button>;
  }
  return <>
    {trigger(false)}
    {trigger(true)}
    {selected && !live.isShielded() && <PublicClaimModal key={speaker} snapshot={selected.actor} send={send}
      recording={{ ...recording, visits: privateVisit ? selected.visits : [] }}
      onClose={() => setSpeaker('')} />}
  </>;
}
