import { useEffect, useState } from 'react';
import { Megaphone, MessageCircle } from 'lucide-react';
import { publicRoleDescription } from '@ticktale/content/roles';
import type { GameDto } from '@ticktale/protocol';
import { useLive } from '../../single-player/live-storytelling/context';
import { remoteWriteBlocked, type DayClaimCommand, type RoomSnapshot } from '../model';
import type { PanelProps } from '../panels/types';
import { playerName } from '../text/playerName';
import { dayCommand } from './dayCommand';
import { unavailableReason } from './declarations';
import { dayBlocked, useLiveDay } from './LiveDayProvider';
import { isPrivateVisit } from './PrivateVisit';
import { PublicClaimModal, scriptPublicClaimRoles } from './PublicClaimModal';

function options(snapshot: RoomSnapshot, self: NonNullable<GameDto['self']>) {
  const seat = snapshot.seats.find(item => item.number === self.seat);
  if (!seat?.playerId) return [];
  const actor: RoomSnapshot = {
    ...snapshot, selfSeatId: seat.id, dayAbilities: self.dayAbilities, usedDeclarationsToday: self.usedDeclarationsToday,
    myRole: self.role ? {
      roleId: publicRoleDescription(self.role)?.id ?? self.role, remaining: self.remaining, faction: self.alignment ?? 'good',
    } : undefined,
  };
  // The script determines possible bluffs. Only private visits require the seat's actual available abilities.
  const claims = scriptPublicClaimRoles(actor).some(role => !unavailableReason(actor, role));
  // Private visits use privateVisitStages, including the window before entering night.
  const visits = seat.alive && ['chat', 'nominations', 'execution', 'complete'].includes(snapshot.dayStage)
    ? (self.dayAbilities ?? []).filter(ability => ability.remaining > 0 && !ability.usedToday)
      .map(ability => publicRoleDescription(ability.role)?.id).filter(isPrivateVisit) : [];
  return claims || visits.length ? [{ actor, seat, visits, claims }] : [];
}

export function LiveInitiative({ snapshot, begin }: Pick<PanelProps, 'snapshot' | 'begin'>) {
  const live = useLive();
  const day = useLiveDay();
  const game = live?.state.snapshot.game;
  const [privateVisit, setPrivateVisit] = useState(false);
  const [speaker, setSpeaker] = useState('');
  const [error, setError] = useState('');
  const available = game && !dayBlocked(game) && snapshot.phase === 'day' && snapshot.dayStage === game.dayStage
    && (!game.voting || game.voting.cursor < game.voting.order.length);
  const choices = available ? live?.state.liveDay?.flatMap(({ self }) => options(snapshot, self)) ?? [] : [];
  const selected = choices.find(item => item.seat.id === speaker && (privateVisit ? item.visits.length : item.claims));
  useEffect(() => { if (speaker && !selected) setSpeaker(''); }, [speaker, selected]);
  if (!live || !day || !choices.length) return null;

  const send = (command: DayClaimCommand) => {
    if (!selected || day.busy || remoteWriteBlocked(snapshot)) return false;
    setError('');
    const backendRole = (id: string) => snapshot.roles.find(role =>
      role.icon === id || role.id === id || publicRoleDescription(role.id)?.id === id)?.id ?? id;
    day.submit(selected.seat.number, dayCommand(command, backendRole))
      .then(() => setSpeaker(''))
      .catch(cause => setError(cause instanceof Error ? cause.message : '记录失败，请重试。'));
    // Keep the form and the typed statement until the server accepts it.
    return false;
  };
  function trigger(visit: boolean) {
    const eligible = choices.filter(item => visit ? item.visits.length : item.claims).map(item => item.seat.id);
    if (!eligible.length) return null;
    return <button type="button" className="live-tool" disabled={day!.busy || remoteWriteBlocked(snapshot)}
      onClick={event => begin({
        kind: 'players', title: visit ? '选择私访玩家' : '选择声明玩家', showAvatars: true, finishOnPick: true, count: 1,
        eligible, trigger: event.currentTarget,
        complete: ([id]) => { if (id) { setError(''); setPrivateVisit(visit); setSpeaker(id); } },
      })}>{visit ? <><MessageCircle size={16} />私访</> : <><Megaphone size={16} />{game?.voting ? '插入声明' : '公开声明'}</>}</button>;
  }
  return <>
    {trigger(false)}
    {trigger(true)}
    {selected && !live.isShielded() && <PublicClaimModal key={speaker} snapshot={selected.actor} send={send}
      recording={{ name: playerName(selected.seat.number, selected.seat.name), visits: privateVisit ? selected.visits : [], busy: day.busy, error }}
      onClose={() => setSpeaker('')} />}
  </>;
}
