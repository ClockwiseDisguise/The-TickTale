import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CATEGORY_NAMES } from '../../../shared/roles/catalog';
import { notify } from '../../../shared/ui/useToast';
import type { RoomTab } from '../mobile/MobileRoomNav';
import { isPreparing, isStoryteller, remoteWriteBlocked, type Category, type GameAdapter, type RoomSnapshot } from '../model';
import type { StaticTab, useRoomPanels } from '../room/useRoomPanels';
import { resolveActionSelection, resolveSelectionEligible, sameList, sameSelectionBounds } from './resolve';
import { canPick, type Selection } from './types';

type SelectionOrigin = {
  staticTab: StaticTab; dynamicTab: RoomTab; staticScroll: number; dynamicScroll: number; x: number; y: number;
  trigger: HTMLElement | null; panel: 'static' | 'dynamic'; setupPermission?: 'storyteller' | 'aiSeats';
};
type SelectionSource = Partial<Pick<SelectionOrigin, 'panel' | 'setupPermission'>>;

interface Options {
  snapshot: RoomSnapshot;
  adapter: GameAdapter;
  panels: ReturnType<typeof useRoomPanels>;
  publicDeclarationOpen: boolean;
  canManageAiSeatsIn(state: RoomSnapshot): boolean;
}

export function useRoomSelection({ snapshot, adapter, panels, publicDeclarationOpen, canManageAiSeatsIn }: Options) {
  const host = isStoryteller(snapshot);
  const {
    live, isCompactViewport, requestedStaticTab, setStaticTab, dynamicTab, setDynamicTab, setMobileView,
    staticPanel, dynamicPanel, staticContent, dynamicContent, tabs, defaultTab, scheduleFocus, cancelFocus,
  } = panels;
  const [selection, setSelection] = useState<Selection | null>(null);
  const staticTab = selection ? (selection.kind === 'players' ? 'status' : 'script') : requestedStaticTab;
  const showSelectionDock = isCompactViewport && !!selection && !selection.finishOnPick && selection.presetSeat === undefined && !publicDeclarationOpen;
  const [collapsedRoleGroups, setCollapsedRoleGroups] = useState<Category[]>([]);
  const [closingSelection, setClosingSelection] = useState<Selection | null>(null);
  const bannerSelection = selection ?? (!isCompactViewport ? closingSelection : null);
  const publicSelectionContent = useRef<HTMLDivElement>(null);
  const selectionOrigin = useRef<SelectionOrigin | null>(null);

  function toggleCategory(category: Category) {
    setCollapsedRoleGroups(list => list.includes(category) ? list.filter(id => id !== category) : [...list, category]);
  }

  const resetSelection = useCallback(() => {
    selectionOrigin.current = null;
    setSelection(null);
    setClosingSelection(null);
    cancelFocus();
  }, [cancelFocus]);

  function begin(request: Omit<Selection, 'selected'>, source: SelectionSource = {}) {
    setClosingSelection(null);
    const eligible = new Set(request.eligible);
    if (request.kind === 'roles') {
      // 仅在打开时折叠没有候选角色的分组，后续快照保留用户的展开状态。
      const available = new Set(snapshot.roles.filter(role => eligible.has(role.icon)).map(role => role.team));
      setCollapsedRoleGroups((Object.keys(CATEGORY_NAMES) as Category[]).filter(category => !available.has(category)));
    }
    const trigger = request.trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    selectionOrigin.current ??= {
      staticTab, dynamicTab, staticScroll: staticContent.current?.scrollTop ?? 0, dynamicScroll: dynamicContent.current?.scrollTop ?? 0,
      x: window.scrollX, y: window.scrollY, trigger, ...source,
      panel: source.panel ?? (staticPanel.current?.contains(trigger) ? 'static' : 'dynamic'),
    };
    const selected = [...new Set(request.initialSelected)].filter(id => eligible.has(id)).slice(0, request.count);
    setSelection({ ...request, selected }); setStaticTab(request.kind === 'players' ? 'status' : 'script');
    scheduleFocus(() => {
      if (publicDeclarationOpen) {
        publicSelectionContent.current?.focus({ preventScroll: true });
        return;
      }
      if (staticContent.current) staticContent.current.scrollTop = 0;
      if (!isCompactViewport) staticPanel.current?.scrollIntoView?.({ behavior: 'instant', block: 'nearest' });
      staticPanel.current?.focus({ preventScroll: true });
    });
  }

  function selectionSourceAvailable(state: RoomSnapshot) {
    const origin = selectionOrigin.current;
    if (!origin) return false;
    if (origin.setupPermission === 'storyteller') return isPreparing(state) && isStoryteller(state);
    if (origin.setupPermission === 'aiSeats') return canManageAiSeatsIn(state);
    // The static picker itself replaces its source tab. Dynamic source forms stay mounted while hidden.
    return origin.panel === 'static' || !origin.trigger || origin.trigger.isConnected;
  }

  function clearPreset() {
    const state = adapter.getSnapshot();
    if (!selectionSourceAvailable(state)) return finishSelection();
    if (!remoteWriteBlocked(state) && selection?.clearPreset?.()) finishSelection();
  }

  function choose(id: string) {
    if (selection && !selectionSourceAvailable(adapter.getSnapshot())) {
      finishSelection();
      return;
    }
    if (selection?.presetSeat && snapshot.presetCandidates && !snapshot.presetCandidates.find(item => item.seat === selection.presetSeat)?.roles.includes(id)) return;
    if (!selection || selection.currentSelection?.().disabled || !canPick(selection, id)) return;
    if (isCompactViewport && selection.clearPreset && selection.selected.includes(id)) return clearPreset();
    const selected = selection.presetSeat ? [id] : selection.selected.includes(id) ? selection.selected.filter(item => item !== id)
      : selection.count === 1 ? [id]
      : selection.selected.length < selection.count ? [...selection.selected, id] : undefined;
    if (!selected || remoteWriteBlocked(snapshot)) return;
    setSelection({ ...selection, selected });
    selection.complete(selected);
    if (selection.presetSeat || selection.finishOnPick) finishSelection();
  }

  function finishSelection(returnToSubmit = false) {
    const origin = selectionOrigin.current;
    if (!selection) return;
    selectionOrigin.current = null;
    setSelection(null); setClosingSelection(null);
    if (origin) restoreSelectionOrigin(origin, returnToSubmit);
  }

  function restoreSelectionOrigin(origin: SelectionOrigin, returnToSubmit = false) {
    const panel = origin.panel;
    const fallbackTab = live ? defaultTab : host ? 'settings' : snapshot.viewer === 'spectator' && isCompactViewport ? 'vote' : 'role';
    setStaticTab(origin.staticTab);
    setDynamicTab(tabs.some(tab => tab.id === origin.dynamicTab) ? origin.dynamicTab : fallbackTab);
    if (isCompactViewport && !publicDeclarationOpen) setMobileView(panel === 'static' ? 'table' : 'dynamic');
    scheduleFocus(() => {
      if (staticContent.current) staticContent.current.scrollTop = origin.staticScroll;
      if (dynamicContent.current) dynamicContent.current.scrollTop = origin.dynamicScroll;
      if (!isCompactViewport) window.scrollTo({ left: origin.x, top: origin.y, behavior: 'instant' });
      const dialog = document.querySelector<HTMLDialogElement>('dialog[open]');
      if (dialog) {
        if (origin.trigger?.isConnected && dialog.contains(origin.trigger)) {
          (origin.trigger.matches(':disabled') ? dialog : origin.trigger).focus({ preventScroll: true });
        }
        return;
      }
      const submitContainer = origin.trigger?.closest('.action-card, .action-shell, [data-selection-form], .voting-action-controls');
      const submit = returnToSubmit ? submitContainer?.querySelector<HTMLButtonElement>('button[data-selection-submit]:not(:disabled)') : undefined;
      const trigger = origin.trigger?.isConnected && !origin.trigger.matches(':disabled') ? origin.trigger : null;
      const target = submit ?? trigger ?? (panel === 'static' ? staticPanel.current : dynamicPanel.current);
      if (submit) submit.scrollIntoView?.({ block: 'nearest' });
      target?.focus({ preventScroll: true });
    });
  }

  function cancelSelection() {
    if (!selection) return;
    selection.cancel?.();
    const origin = selectionOrigin.current;
    const trigger = origin?.trigger;
    setClosingSelection(isCompactViewport ? null : selection);
    setSelection(null); selectionOrigin.current = null;
    cancelFocus();
    if (origin && (isCompactViewport || live) && !publicDeclarationOpen) restoreSelectionOrigin(origin);
    else if (publicDeclarationOpen) scheduleFocus(() => {
      const dialog = document.querySelector<HTMLDialogElement>('dialog[open]');
      if (dialog) (trigger?.isConnected && dialog.contains(trigger) && !trigger.matches(':disabled') ? trigger : dialog).focus({ preventScroll: true });
    });
  }

  useLayoutEffect(() => {
    if (selection && !selectionSourceAvailable(snapshot)) finishSelection();
  }, [snapshot, selection, dynamicTab]);
  useEffect(() => {
    if (!selectionOrigin.current || !selection?.decisionId) return;
    const action = host ? snapshot.queue.find(item => item.id === selection.decisionId) : snapshot.myAction;
    if (!action || action.id !== selection.decisionId || action.canAnswer === false || snapshot.network.connection !== 'connected') {
      cancelSelection(); notify('当前行动已更新，请查看最新提示。', 'info'); return;
    }
    const resolved = resolveActionSelection(snapshot, action, selection);
    if (!sameSelectionBounds(selection, resolved)) {
      setSelection({ ...selection, ...resolved }); notify('可选范围已更新。', 'info');
    }
  }, [snapshot]);
  useEffect(() => {
    setSelection(current => {
      if (!current) return current;
      const eligible = resolveSelectionEligible(snapshot, current);
      if (!eligible || sameList(eligible, current.eligible)) return current;
      return { ...current, eligible, selected: current.selected.filter(id => eligible.includes(id)) };
    });
  }, [snapshot]);
  useEffect(() => {
    if (!selectionOrigin.current || !selection?.currentSelection) return;
    const current = selection.currentSelection();
    if (current.disabled && !remoteWriteBlocked(snapshot)) { finishSelection(); return; }
    if (!sameList(current.selected, selection.selected)) {
      setSelection(value => value === selection ? { ...value, selected: current.selected } : value);
    }
  }, [snapshot, selection]);

  return {
    selection, staticTab, bannerSelection, showSelectionDock, publicSelectionContent,
    clearPreset: selection?.clearPreset ? { disabled: remoteWriteBlocked(snapshot), onClick: clearPreset } : undefined,
    collapsedRoleGroups, toggleCategory, begin, choose, finishSelection, cancelSelection,
    resetSelection, onSelectionExited: () => setClosingSelection(null),
  };
}
