import { useCallback, useEffect, useState } from 'react';
import { canOpenPublicClaim } from '../day/PublicClaimModal';
import { isStoryteller, type RoomMember, type RoomSnapshot } from '../model';
import type { AiConfigIssue } from '../preparation/SetupControls';
import type { RoomEndAction } from './RoomEndDialog';
import type { TablePanel } from '../table-extras/table';

type RoomDialog =
  | { kind: 'confirm'; title: string; body: string; action(): void }
  | { kind: 'end'; action: RoomEndAction; gameId?: string }
  | { kind: 'rename' }
  | { kind: 'roomKey' }
  | { kind: 'invite'; panel: 'share' | 'settings' }
  | { kind: 'distribution' }
  | { kind: 'publicClaim' }
  | { kind: 'seatHistory'; seatId?: string }
  | { kind: 'table'; panel: TablePanel }
  | { kind: 'seat'; seatId: string }
  | { kind: 'member'; member: RoomMember }
  | { kind: 'aiPrompt'; issue: AiConfigIssue }
  | { kind: 'seatNote'; seatId: string };

interface Options {
  snapshot: RoomSnapshot;
  publicDeclarationOpen: boolean;
  roomAction: 'close' | 'abortRoom' | undefined;
  canFinish: boolean;
  canManageAccess: boolean;
  shouldCheckHostAi: boolean;
  profileId: string;
  aiConfigIssue: AiConfigIssue | undefined;
  resetSelection(): void;
}

export function useRoomDialogs({
  snapshot, publicDeclarationOpen, roomAction, canFinish, canManageAccess, shouldCheckHostAi, profileId, aiConfigIssue, resetSelection,
}: Options) {
  const [dialog, setDialog] = useState<RoomDialog | null>(null);
  const closeDialog = useCallback((...kinds: RoomDialog['kind'][]) => {
    // 异步提交结束时，用户可能已打开其他弹窗。
    setDialog(current => current && kinds.includes(current.kind) ? null : current);
  }, []);
  function confirm(title: string, body: string, action: () => void) {
    setDialog({ kind: 'confirm', title, body, action });
  }

  const managedSeat = dialog?.kind === 'seat' ? snapshot.seats.find(seat => seat.id === dialog.seatId) : undefined;
  const noteSeat = dialog?.kind === 'seatNote' ? snapshot.seats.find(seat => seat.id === dialog.seatId) : undefined;
  const seatNotesActive = !isStoryteller(snapshot) && (snapshot.phase === 'night' || snapshot.phase === 'day');
  const showPublicClaimEntry = canOpenPublicClaim(snapshot);
  const blockingDialog = dialog?.kind === 'publicClaim' || dialog?.kind === 'confirm' || dialog?.kind === 'end'
    || dialog?.kind === 'seatHistory' || dialog?.kind === 'table' || dialog?.kind === 'aiPrompt' || dialog?.kind === 'distribution' || !!managedSeat;

  useEffect(() => { if (!seatNotesActive) closeDialog('seatNote'); }, [seatNotesActive, closeDialog]);
  useEffect(() => {
    if (!snapshot.rolesDealt || snapshot.phase === 'finished') closeDialog('seatHistory');
  }, [snapshot.rolesDealt, snapshot.phase, closeDialog]);
  useEffect(() => {
    if (!publicDeclarationOpen) return;
    resetSelection();
    closeDialog('confirm', 'aiPrompt', 'distribution', 'publicClaim', 'seat', 'seatHistory', 'table', 'member', 'rename', 'roomKey');
  }, [publicDeclarationOpen, resetSelection, closeDialog]);
  useEffect(() => { if (!showPublicClaimEntry) closeDialog('publicClaim'); }, [showPublicClaimEntry, closeDialog]);
  useEffect(() => { closeDialog('end'); }, [roomAction, canFinish, snapshot.gameId, publicDeclarationOpen, closeDialog]);
  useEffect(() => { if (!canManageAccess) closeDialog('invite', 'roomKey'); }, [canManageAccess, closeDialog]);
  useEffect(() => { if (!shouldCheckHostAi) closeDialog('aiPrompt'); }, [shouldCheckHostAi, profileId, closeDialog]);
  useEffect(() => { if (!aiConfigIssue) closeDialog('aiPrompt'); }, [aiConfigIssue, closeDialog]);
  useEffect(() => {
    if (!snapshot.rolesDealt) return;
    closeDialog('seat', 'distribution', 'confirm', 'aiPrompt', 'table');
    resetSelection();
  }, [snapshot.rolesDealt, resetSelection, closeDialog]);

  return {
    dialog, setDialog, closeDialog, confirm, managedSeat, noteSeat, seatNotesActive, showPublicClaimEntry, blockingDialog,
  };
}
