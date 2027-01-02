import { useEffect, useState } from 'react';
import type { TableAction } from '@ticktale/core';
import { useCopy } from '../../../shared/i18n';
import { notify } from '../../../shared/ui/useToast';
import { isStoryteller, remoteWriteBlocked, type RoomSnapshot } from '../model';
import type { useRoomCommands } from '../room/useRoomCommands';
import type { useRoomDialogs } from '../room/useRoomDialogs';
import type { useRoomSelection } from '../selection/useRoomSelection';
import { fingerprint, inverseChange, placementAvailable, type Placement, type TablePanel } from './table';

interface Options {
  snapshot: RoomSnapshot;
  send: ReturnType<typeof useRoomCommands>['send'];
  picker: ReturnType<typeof useRoomSelection>;
  dialogs: ReturnType<typeof useRoomDialogs>;
  manual: boolean;
  disabled: boolean;
}

export function useTableExtras({ snapshot, send, picker, dialogs, manual, disabled }: Options) {
  const { t } = useCopy();
  const [receipt, setReceipt] = useState<ReturnType<typeof inverseChange>>();
  const [focusSeat, setFocusSeat] = useState<number>();
  const { dialog, setDialog, closeDialog } = dialogs;
  const { selection, begin, cancelSelection, finishSelection } = picker;
  const panel = dialog?.kind === 'table' ? dialog.panel : undefined;
  const table = snapshot.extras;
  const manager = !!table?.canManage && isStoryteller(snapshot) && snapshot.phase !== 'finished';
  const busy = disabled || remoteWriteBlocked(snapshot);
  const blocked = busy || !!table?.locked || !manager;
  const admissionBlocked = busy || !manager || (!!table?.locked && !table.canReserveTraveler);
  const placement = selection?.placement;
  const valid = !placement || placementAvailable(snapshot, placement);
  useEffect(() => {
    if (placement && !valid) finishSelection();
  }, [placement, valid]);
  useEffect(() => {
    setReceipt(undefined);
    setFocusSeat(undefined);
  }, [snapshot.gameId, snapshot.phase, snapshot.viewer]);
  useEffect(() => {
    if (dialog?.kind !== 'table') return;
    const { panel } = dialog;
    const viewable = panel.page === 'all' || panel.page === 'legend' || panel.page === 'person';
    if (!table || (!viewable && !manager)) closeDialog('table');
  }, [dialog, manager, !!table, closeDialog]);

  if (!table) return;
  function open(view?: TablePanel) {
    if (view) setDialog({ kind: 'table', panel: view });
    else closeDialog('table');
  }
  const manage = () => open({ page: 'manage' });
  function backTo(person: { id: string; origin?: 'manager' | 'history' }) {
    if (person.origin === 'history') setDialog({ kind: 'seatHistory', seatId: person.id });
    else open({ page: 'person', id: person.id, origin: person.origin });
  }
  function arrange(candidate: Placement['candidate'], cancel: () => void, requested?: boolean) {
    if (!table || selection || (candidate.kind === 'admit' ? admissionBlocked : blocked)) return;
    const { name, seat } = candidate;
    closeDialog('table', 'seatHistory');
    setReceipt(undefined);
    setFocusSeat(undefined);
    begin({
      kind: 'players', count: 1, title: `为 ${seat}号 ${name.length > 5 ? name.slice(0, 4) + '…' : name} 选座`,
      placement: { candidate, order: table.order, requested },
      eligible: snapshot.seats.filter(item => item.number !== seat).map(item => item.id),
      cancel,
      // 点选只固定预览，确认时才发送命令。
      complete() {},
    }, { panel: 'static' });
  }
  function commit(action: TableAction, success: () => void = open, focus?: number) {
    if (!table || !valid || (action.kind === 'admit' ? admissionBlocked : blocked)) return;
    if (action.kind === 'admit' && table.canReserveTraveler) action = { ...action, afterAction: true };
    const inverse = inverseChange(table, action);
    send({ type: 'tableAction', action }, () => {
      setReceipt(inverse);
      if (action.kind === 'admit' && action.afterAction) notify(t('已预约，当前行动结束后自动入座。'), 'success');
      else setFocusSeat(focus);
      success();
    });
  }
  const undo = receipt && manager && receipt.expected === fingerprint(table) ? {
    message: receipt.message,
    apply: () => {
      if (!blocked) send({ type: 'tableAction', action: receipt.undo }, () => setReceipt(undefined));
    },
  } : undefined;
  return {
    snapshot, table, panel, manager, busy, blocked, admissionBlocked, manual, selection, focusSeat,
    open, manage, backTo, arrange, commit, undo, send, cancelSelection, finishSelection, setFocusSeat,
  };
}

export type TableControls = NonNullable<ReturnType<typeof useTableExtras>>;
