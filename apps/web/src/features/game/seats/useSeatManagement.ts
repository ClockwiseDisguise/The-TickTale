import { useEffect, useMemo, useState } from 'react';
import type { AiSettingsResponseDto } from '@ticktale/protocol';
import { HttpFailure } from '../../../shared/network';
import type { RoomEntry } from '../../../shared/types';
import { notify } from '../../../shared/ui/useToast';
import { getAiSettings } from '../../account/remoteTransport';
import { useAiTrialRefresh } from '../../account/useAiTrialRefresh';
import { guestAiRestricted, isPreparing, isStoryteller, type RoomMember, type RoomSnapshot, type Seat } from '../model';
import type { GrimoirePreview } from '../panels/GrimoirePanel';
import type { AiConfigIssue } from '../preparation/SetupControls';
import type { useRoomCommands } from '../room/useRoomCommands';
import type { useRoomDialogs } from '../room/useRoomDialogs';
import type { useRoomPanels } from '../room/useRoomPanels';
import type { useRoomSelection } from '../selection/useRoomSelection';
import { playerName } from '../text/playerName';
import { useSeatNotes } from './useSeatNotes';
import { seatRoleChoice } from './perceivedRole';
import { regularSeats, travelerAt } from '../table-extras/table';

interface AccessOptions {
  room: RoomEntry;
  snapshot: RoomSnapshot;
  active: boolean;
  roomManagement: boolean;
  simulation: boolean;
  panels: ReturnType<typeof useRoomPanels>;
}

// 选座开始前和点选时共用同一套权限规则，点选时传入适配器的最新快照。
export function useRoomMemberAccess({ room, snapshot, active, roomManagement, simulation, panels }: AccessOptions) {
  const { live, isCompactViewport } = panels;
  const onlineGuest = room.profile.guest === true;
  const preparing = isPreparing(snapshot);
  const roomHost = snapshot.roomMembers.some(member => member.self && member.host);
  const isHostAccount = snapshot.isRoomHost ?? roomHost;
  const canManageAccess = active && roomManagement && isHostAccount && preparing && !live && !simulation;
  const shouldCheckHostAi = canManageAccess && !onlineGuest;
  function canRemoveAiSeatsIn(state: RoomSnapshot) {
    return roomManagement && isPreparing(state) && (state.storytellerKind === 'ai'
      ? state.isRoomHost ?? state.roomMembers.some(member => member.self && member.host)
      : isStoryteller(state));
  }
  function canManageAiSeatsIn(state: RoomSnapshot) {
    return canRemoveAiSeatsIn(state) && !onlineGuest && !guestAiRestricted(state);
  }
  const canManageAiSeats = canManageAiSeatsIn(snapshot);
  const canRemoveAiSeats = canRemoveAiSeatsIn(snapshot);

  const [hostAiSettings, setHostAiSettings] = useState<AiSettingsResponseDto | null>(null);
  const [hostAiError, setHostAiError] = useState<'unavailable' | null>(null);
  useAiTrialRefresh(shouldCheckHostAi ? hostAiSettings?.trial : null, setHostAiSettings);
  useEffect(() => {
    if (!shouldCheckHostAi) { setHostAiSettings(null); setHostAiError(null); return; }
    let mounted = true;
    const check = () => {
      void getAiSettings().then(settings => {
        if (!mounted) return;
        setHostAiSettings(settings);
        setHostAiError(null);
      }, error => {
        if (!mounted) return;
        if (error instanceof HttpFailure && error.code === 'ai-settings-unavailable') {
          setHostAiSettings(null);
          setHostAiError('unavailable');
        }
      });
    };
    check();
    window.addEventListener('focus', check);
    return () => { mounted = false; window.removeEventListener('focus', check); };
  }, [shouldCheckHostAi, room.profile.id]);
  const aiSeatCount = snapshot.roomMembers.filter(member => member.aiControlled).length;
  const aiTrialMaxSeats = hostAiSettings?.trial?.maxAiSeats || undefined;
  const { aiConfigIssue, aiSourceSummary } = useMemo<{ aiConfigIssue?: AiConfigIssue; aiSourceSummary?: string }>(() => {
    if (hostAiError === 'unavailable') return { aiConfigIssue: 'unavailable' };
    if (!hostAiSettings) return {};
    const trial = hostAiSettings.trial;
    if (trial?.mode === 'trial') {
      if (!trial.available) {
        const issue: AiConfigIssue = trial.unavailableReason === 'account-exhausted'
          ? 'trial-exhausted'
          : trial.unavailableReason === 'site-daily-exhausted'
            ? 'trial-daily-limit'
            : 'trial-disabled';
        return { aiConfigIssue: issue };
      }
      if (trial.maxAiSeats > 0 && aiSeatCount > trial.maxAiSeats) {
        return { aiConfigIssue: 'trial-seat-limit' };
      }
      const remaining = `今日剩余 ${trial.accountRemaining} / ${trial.accountQuota} 次`;
      return { aiSourceSummary: isCompactViewport ? `平台免费体验\n${remaining}` : `当前 AI 来源：平台免费体验（${remaining}）` };
    }
    const ready = hostAiSettings.entries.some(entry => entry.available && entry.hasKey);
    if (!ready) return { aiConfigIssue: 'unconfigured' };
    return trial?.enabled ? { aiSourceSummary: '当前 AI 来源：我的模型配置' } : {};
  }, [hostAiError, hostAiSettings, aiSeatCount, isCompactViewport]);
  return {
    roomManagement, roomHost, onlineGuest, canManageAccess, canManageAiSeatsIn, canManageAiSeats, canRemoveAiSeats,
    shouldCheckHostAi, aiConfigIssue, aiSourceSummary, aiTrialMaxSeats, aiSeatCount, trial: hostAiSettings?.trial,
  };
}

interface Options {
  roomId: string;
  snapshot: RoomSnapshot;
  access: ReturnType<typeof useRoomMemberAccess>;
  panels: ReturnType<typeof useRoomPanels>;
  begin: ReturnType<typeof useRoomSelection>['begin'];
  dialogs: ReturnType<typeof useRoomDialogs>;
  commands: ReturnType<typeof useRoomCommands>;
  editingGrimoire?: GrimoirePreview;
}

export function useSeatManagement({ roomId, snapshot, access, panels, begin, dialogs, commands, editingGrimoire }: Options) {
  const { roomManagement, roomHost, onlineGuest, canManageAiSeats, canRemoveAiSeats, aiConfigIssue, aiSeatCount, trial } = access;
  const { live, showDynamic, showTable, setDynamicTab, staticContent, dynamicContent, dynamicPanel, scheduleFocus } = panels;
  const { managedSeat, seatNotesActive, setDialog, closeDialog, confirm } = dialogs;
  const { send, leaveRoom } = commands;
  const host = isStoryteller(snapshot);
  const preparing = isPreparing(snapshot);
  const seatNotes = useSeatNotes(roomId, snapshot.startedAt, seatNotesActive);
  const [reviewSeatId, setReviewSeatId] = useState<string>();
  useEffect(() => { setReviewSeatId(undefined); }, [snapshot.gameId, snapshot.phase]);
  const emptyCount = snapshot.seats.filter(seat => !seat.playerId).length;
  const openAiPlayers = canManageAiSeats ? () => {
    showTable('members');
    if (staticContent.current) staticContent.current.scrollTop = 0;
  } : undefined;
  const managedMember = managedSeat?.playerId ? snapshot.roomMembers.find(member => member.id === managedSeat.playerId) : undefined;

  function requireHostAiConfig(action: () => void, additionalAiSeats = 0) {
    if (aiConfigIssue) { setDialog({ kind: 'aiPrompt', issue: aiConfigIssue }); return; }
    if (trial?.mode === 'trial' && trial.available && trial.maxAiSeats > 0 && aiSeatCount + additionalAiSeats > trial.maxAiSeats) {
      setDialog({ kind: 'aiPrompt', issue: 'trial-seat-limit' });
      return;
    }
    action();
  }

  function preset(seat: Seat) {
    const state = snapshot;
    if (!isStoryteller(state) || !isPreparing(state)) return;
    if (!state.scriptId) { notify('请先选择剧本', 'info'); showDynamic('settings'); return; }
    const eligible = state.presetCandidates
      ? state.presetCandidates.find(item => item.seat === seat.number)?.roles ?? []
      : state.network.enabledRoleIds.filter(id => state.script?.roles.includes(id) && !state.secretSeats.some(other => other.id !== seat.id && other.presetRole === id));
    closeDialog('seat'); setDynamicTab('settings');
    const existing = state.secretSeats.find(item => item.id === seat.id)?.presetRole;
    begin({ kind: 'roles', presetSeat: seat.number, count: 1, eligible, initialSelected: existing ? [existing] : [],
      title: `为 ${playerName(seat.number, seat.name)}预设角色`,
      clearPreset: existing ? () => send({ type: 'preset', id: seat.id, text: '' }) : undefined,
      complete: ([role]) => { if (role) send({ type: 'preset', id: seat.id, text: role }); } },
    { panel: 'static', setupPermission: 'storyteller' });
  }

  function chooseAiSeat(seatId?: string) {
    requireHostAiConfig(() => {
      if (seatId) { send({ type: 'addAiAtSeat', id: seatId }); return; }
      const freeSeats = (state: RoomSnapshot) => state.seats.filter(seat => !seat.playerId).map(seat => seat.id);
      begin({ kind: 'players', count: 1, eligible: freeSeats(snapshot), title: '选择 AI 玩家的空座位',
        currentCandidates: freeSeats, finishOnPick: true, complete: ([id]) => { if (id) send({ type: 'addAiAtSeat', id }); },
      }, { panel: 'static', setupPermission: 'aiSeats' });
    }, 1);
  }

  function arrangeMember(member: RoomMember) {
    const candidates = (state: RoomSnapshot) => regularSeats(state).filter(seat => live ? seat.playerId !== member.id : !seat.playerId);
    const free = candidates(snapshot);
    if (!free.length) { notify('当前没有空座位', 'info'); return; }
    begin({ kind: 'players', count: 1, eligible: free.map(seat => seat.id),
      currentCandidates: state => candidates(state).map(seat => seat.id),
      title: `为「${member.name}」选择座位`, finishOnPick: true,
      complete: ([seatId]) => { const seat = snapshot.seats.find(item => item.id === seatId); if (seat) send({ type: 'assignSeat', id: member.id, value: seat.number }); } },
    { panel: 'static', setupPermission: 'storyteller' });
  }

  function unseatMember(member: RoomMember) {
    if (member.seat === null) return;
    confirm('移出座位', `确认将 ${member.name} 移出 ${member.seat} 号座位？玩家仍留在房间。`, () => send({ type: 'removePlayer', id: String(member.seat) }));
  }
  function kickMember(member: RoomMember) {
    if (member.aiControlled) {
      confirm('移除 AI 玩家', `移除后，${member.seat} 号座位可重新入座。`, () => send({ type: 'kick', id: member.id }));
      return;
    }
    confirm('移出成员', `确认将 ${member.name} 移出房间？`, () => send({ type: 'kick', id: member.id }));
  }

  function transferHost(member: RoomMember) {
    const warning = preparing && snapshot.hasKey ? '已发的免密邀请链接将立即失效。' : '';
    confirm('转让房主', `确认将房间管理权交给${member.name}？${warning}`, () => send({ type: 'transferHost', id: member.id }));
  }
  function transferStoryteller(member: RoomMember) {
    const seatNote = member.seat === null ? '' : `TA 当前在 ${member.seat} 号座位，接任后将让出该座位。`;
    confirm('转让说书人', `确认将说书人身份交给「${member.name}」？${seatNote}`, () => send({ type: 'transferStoryteller', id: member.id }));
  }
  function takeStoryteller() {
    const body = snapshot.storytellerKind === 'ai' ? '收回后由你主持本局，AI 主持将停止。是否继续？' : '收回后由你主持本局，当前说书人将不再主持。是否继续？';
    confirm('收回说书人', body, () => send({ type: 'chooseStoryteller', key: 'human' }));
  }
  function appointAiStoryteller() {
    requireHostAiConfig(() => {
      confirm('交给 AI 说书人', 'AI 将使用你的账号模型配置主持本局。是否继续？', () => send({ type: 'chooseStoryteller', key: 'ai' }));
    });
  }
  function leaveMembership() {
    confirm('离开房间', '离开后将退出本房间，不影响其他成员继续游戏。', leaveRoom);
  }

  function choosePerceivedRole(seat: Seat) {
    if (!host || !isPreparing(snapshot)) return;
    closeDialog('seat');
    const choice = seatRoleChoice(snapshot, seat.number);
    if (choice) begin({ kind: 'roles', count: 1, eligible: choice.candidates, initialSelected: choice.value ? [choice.value] : [],
      currentCandidates: state => {
        const current = seatRoleChoice(state, seat.number);
        return current?.id === choice.id ? current.candidates : [];
      },
      title: choice.prompt, finishOnPick: true,
      clearPreset: choice.optional && choice.value ? () => send({ type: 'roleChoice', id: seat.id, key: choice.id, text: '' }) : undefined,
      complete: ([role]) => { if (role) send({ type: 'roleChoice', id: seat.id, key: choice.id, text: role }); } },
    { panel: 'static', setupPermission: 'storyteller' });
  }

  function reviewSeat(seat: Seat) {
    setReviewSeatId(seat.id); showDynamic('settlement');
    scheduleFocus(() => {
      dynamicContent.current?.scrollTo?.({ top: 0, behavior: 'instant' });
      dynamicPanel.current?.scrollIntoView?.({ behavior: 'instant', block: 'start' });
      dynamicPanel.current?.focus({ preventScroll: true });
    });
  }

  function pickSeatNoteRole(seat: Seat, slotIndex: number) {
    if (!seatNotesActive) return;
    const eligible = snapshot.script?.roles.length ? snapshot.script.roles : snapshot.roles.map(role => role.icon);
    const existing = seatNotes.notes[seat.id]?.roles[slotIndex];
    closeDialog('seatNote');
    begin({ kind: 'roles', count: 1, eligible, initialSelected: existing ? [existing] : [],
      title: `为 ${playerName(seat.number, seat.name)}选择推测角色`, finishOnPick: true,
      complete: ([role]) => { seatNotes.setRoleSlot(seat.id, slotIndex, role); setDialog({ kind: 'seatNote', seatId: seat.id }); },
      cancel: () => { setDialog({ kind: 'seatNote', seatId: seat.id }); } },
    { panel: 'static' });
  }

  function manageSeat(seat: Seat) {
    const traveler = travelerAt(snapshot, seat);
    if (editingGrimoire) editingGrimoire.open(seat.number);
    else if (snapshot.phase === 'finished') reviewSeat(seat);
    else if (live && host && seat.playerId && snapshot.rolesDealt) setDialog({ kind: 'seatHistory', seatId: seat.id });
    else if (seatNotesActive) setDialog({ kind: 'seatNote', seatId: seat.id });
    else if (traveler) setDialog({ kind: 'table', panel: { page: 'person', id: traveler.id } });
    else if (preparing) setDialog({ kind: 'seat', seatId: seat.id });
  }

  function seatClick(seat: Seat) {
    if (editingGrimoire || !preparing || travelerAt(snapshot, seat)) return manageSeat(seat);
    if (host) preset(seat);
    else if (seat.id === snapshot.selfSeatId || (canRemoveAiSeats && snapshot.roomMembers.some(member => member.id === seat.playerId && member.aiControlled))) manageSeat(seat);
    else if (!seat.playerId) send({ type: 'sit', id: seat.id });
  }

  const clear = () => send({ type: 'clearAiSeats' });
  const aiSeats = canManageAiSeats ? {
    pick: () => chooseAiSeat(),
    fill: () => requireHostAiConfig(() => send({ type: 'fillAiSeats' }), emptyCount),
    clear,
  } : canRemoveAiSeats && aiSeatCount ? { clear } : undefined;
  const storyteller = {
    canTakeStoryteller: roomManagement && preparing && roomHost && !host,
    canUseAiStoryteller: roomManagement && !onlineGuest && preparing && roomHost && snapshot.storytellerKind !== 'ai',
    onTakeStoryteller: takeStoryteller,
    onUseAiStoryteller: appointAiStoryteller,
  };

  return {
    ring: {
      onSeat: seatClick, onManage: manageSeat, onPerceivedRole: choosePerceivedRole, seatNotes: seatNotes.notes,
      review: snapshot.phase === 'finished' ? { selectedSeatId: reviewSeatId, relatedSeats: [] } : undefined,
    },
    members: {
      ...storyteller, aiSeats,
      canArrange: host && preparing, canKick: roomManagement && roomHost && preparing,
      canLeave: roomManagement && !roomHost && !snapshot.isRoomHost && !host && (preparing
        || (snapshot.viewer === 'spectator' && !snapshot.selfSeatId && !!snapshot.extras?.canRequest)),
      canTransferStoryteller: roomManagement && preparing && (roomHost || host),
      onTransferStoryteller: transferStoryteller,
      onTransferHost: roomManagement && snapshot.isRoomHost ? transferHost : undefined,
      onViewProfile: roomManagement && !onlineGuest ? (member: RoomMember) => setDialog({ kind: 'member', member }) : undefined,
      onArrange: arrangeMember, onUnseat: unseatMember, onKick: kickMember, onLeaveRoom: leaveMembership,
    },
    seatDialog: {
      member: managedMember, host, live, canManageAiSeats, canRemoveAiSeats,
      onChooseAiSeat: chooseAiSeat, onKickAi: kickMember, onPreset: preset,
    },
    storyteller, openAiPlayers, startGame: () => requireHostAiConfig(() => send({ type: 'distribute' })),
    seatNotes, pickSeatNoteRole, reviewSeatId, clearReviewSeat: () => setReviewSeatId(undefined),
  };
}
