import { useEffect, useState, type ReactNode } from 'react';
import { Megaphone } from 'lucide-react';
import { publicRoleDescription } from '@ticktale/content/roles';
import type { GameDto } from '@ticktale/protocol';
import { useLive } from '../../single-player/live-storytelling/context';
import { Modal } from '../../../shared/ui/Modal';
import { SelectionJournalButton } from '../journal/SelectionJournal';
import { isMaskedAction, maskedActionTitle } from '../amnesiac/MaskedAction';
import { isStoryteller, remoteWriteBlocked, type DayClaimCommand, type NightAction, type RoomSnapshot } from '../model';
import type { PanelProps } from '../panels/types';
import { playerName } from '../text/playerName';
import { dayCommand } from './dayCommand';
import { unavailableReason } from './declarations';
import { dayBlocked, dayPanelBlocked, useLiveDay } from './LiveDayProvider';
import { knownSeatRole } from '../adapter/knownExtraAbilities';
import { roleById } from '../../../shared/roles/catalog';
import { DayAbilityCard, dayRole, seatDayAbilityKinds, type DayAbilityKind } from './DayAbilityCard';
import { isPrivateVisit } from './PrivateVisit';
import { PublicClaimForm, scriptPublicClaimRoles } from './PublicClaimModal';
import { DeclarationReviewCard } from './DeclarationReviewCard';
import { DeclarationPublication } from './DeclarationFlowDialog';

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
  return [{ actor, seat, kinds, claims }];
}

export function useLiveInitiatives(snapshot: RoomSnapshot) {
  const live = useLive();
  const game = live?.state.snapshot.game;
  const available = game && isStoryteller(snapshot) && !live.isShielded() && !dayPanelBlocked(game)
    && snapshot.phase === 'day' && snapshot.dayStage === game.dayStage
    && (!game.voting || game.voting.cursor < game.voting.order.length);
  return available ? live.state.liveDay?.flatMap(({ self }) => options(snapshot, self)) ?? [] : [];
}

type SeatOptions = ReturnType<typeof options>[number];
export type LiveDayCard = { id: string; kind: 'initiative'; source: SeatOptions; ability: DayAbilityKind };

export function liveDayGroups(choices: SeatOptions[]) {
  return choices.flatMap(source => source.kinds.map(ability => {
    const roleId = dayRole(ability);
    const label = isMaskedAction(ability) ? maskedActionTitle : roleById(roleId)?.name ?? roleId;
    const id = `live-day:${source.seat.number}:${ability}`;
    return {
      id, label, seatNumber: source.seat.number, roleId, isStatic: true,
      title: playerName(source.seat.number, source.seat.name) + ' · ' + label + (isPrivateVisit(ability) ? '私访' : ''),
      cards: [{ id, kind: 'initiative' as const, source, ability }],
    };
  }));
}

function useRecording(source?: SeatOptions) {
  const day = useLiveDay();
  const [error, setError] = useState('');
  useEffect(() => { setError(''); }, [source?.seat.id]);
  const send = (command: DayClaimCommand) => {
    if (!source || !day || day.busy || remoteWriteBlocked(source.actor)) return false;
    setError('');
    const backendRole = (id: string) => source.actor.roles.find(role =>
      role.icon === id || role.id === id || publicRoleDescription(role.id)?.id === id)?.id ?? id;
    day.submit(source.seat.number, dayCommand(command, backendRole))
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
  const eligible = choices.filter(item => item.claims).map(item => item.seat.id);
  if (!game || !day || !eligible.length) return null;
  return <button type="button" className="live-tool live-declaration-trigger"
    disabled={day.busy || dayBlocked(game) || remoteWriteBlocked(snapshot)}
    onClick={event => begin({
      kind: 'players', title: '选择声明玩家', showAvatars: true, finishOnPick: true, count: 1,
      eligible, trigger: event.currentTarget,
      complete: ([id]) => { if (id) day.setSpeaker(id); },
    })}><Megaphone size={18} aria-hidden="true" />{game.voting ? '插入声明' : '代录声明'}</button>;
}

const declarationSteps = ['代录', '裁定', '结果'] as const;

export function LiveDeclarationDialog({ snapshot, send, begin, now, processingAction, presentation, picker, onContinue }:
  Omit<PanelProps, 'room'> & {
    presentation?: RoomSnapshot['declarationPresentation']; processingAction?: NightAction; picker?: ReactNode; onContinue(): void;
  }) {
  const live = useLive()!;
  const { speaker, setSpeaker } = useLiveDay()!;
  const review = snapshot.pendingDeclarationReview;
  const settling = snapshot.declarationReviewDetails?.stage === 'settling';
  const seat = speaker && snapshot.seats.find(item => item.id === speaker);
  const self = seat && live.state.liveDay?.find(item => item.self.seat === seat.number)?.self;
  const selected = self ? options(snapshot, self)[0] : undefined;
  const close = () => setSpeaker();
  const draft = useRecording(selected);
  const editing = !presentation && !review && !settling;
  // Keep the draft mounted until the room snapshot can take over the same dialog.
  useEffect(() => { if (speaker && (!selected || !editing)) setSpeaker(); }, [speaker, selected, editing, setSpeaker]);
  if (!isStoryteller(snapshot) || (editing && !selected)) return null;
  const actor = presentation?.actor ?? review?.actor ?? snapshot.declarationReviewDetails?.actor ?? selected?.seat.number;
  const name = actor && playerName(actor, snapshot.seats.find(item => item.number === actor)?.name);
  const title = name ? `${name} · 公开声明` : '公开声明';
  const step = editing ? 0 : presentation?.stage === 'revealed' ? 2 : 1;
  return <Modal period="day" title={title} dismissible={editing && !draft.recording.busy} onClose={close}
    headingAction={editing && <SelectionJournalButton textOnly title={title} />}>
    <div className="live-declaration">
      <ol className="live-declaration__steps" aria-label="公开声明进度">
        {declarationSteps.map((label, index) => <li key={label} aria-current={index === step ? 'step' : undefined}>{label}</li>)}
      </ol>
      {editing && selected ? <PublicClaimForm key={speaker} snapshot={selected.actor} {...draft} onClose={close} />
        : presentation?.stage === 'revealing' ? <DeclarationPublication snapshot={snapshot} presentation={presentation} now={now} />
        : <div className="public-declaration">
          <DeclarationReviewCard snapshot={snapshot} review={review} processingAction={processingAction} send={send} begin={begin}
            now={now} liveDialog={{ presentation, onContinue }} />
          {picker && <div className="public-declaration__picker game-box--selecting">{picker}</div>}
          {snapshot.network.error && <p role="alert">{snapshot.network.error}</p>}
        </div>}
    </div>
  </Modal>;
}
