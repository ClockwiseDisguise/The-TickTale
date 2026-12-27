import { useCallback, useEffect, useRef, useState } from 'react';
import type { RoomEntry } from '../../../shared/types';
import { liveRoomTabs, type RoomTab } from '../mobile/MobileRoomNav';
import { canEditAiSpeech, isStoryteller, type RoomSnapshot } from '../model';

export type StaticTab = 'status' | 'script' | 'members';

interface Options {
  snapshot: RoomSnapshot;
  initialViewer: RoomEntry['viewer'];
  live: boolean;
  isCompactViewport: boolean;
  resultKey: string | undefined;
}

function defaultStorytellerTab(snapshot: RoomSnapshot, live: boolean): RoomTab {
  if (snapshot.phase === 'day' && snapshot.dayStage === 'chat') return 'decisions';
  if (!live || snapshot.phase === 'setup') return 'settings';
  if (snapshot.phase === 'finished') return 'settlement';
  return snapshot.phase === 'day' ? 'vote' : 'decisions';
}

export function useRoomPanels({ snapshot, initialViewer, live, isCompactViewport, resultKey }: Options) {
  const host = isStoryteller(snapshot);
  const [settingsOpen, setLiveSettingsOpen] = useState(false);
  const liveSettingsOpen = live && settingsOpen;
  const [requestedStaticTab, setStaticTab] = useState<StaticTab>('status');
  const speechHost = canEditAiSpeech(snapshot);
  const aiHostSettings = snapshot.storytellerKind === 'ai' && snapshot.isRoomHost;
  const defaultTab: RoomTab = host ? defaultStorytellerTab(snapshot, live) : 'role';
  const [requestedDynamicTab, setDynamicTab] = useState<RoomTab>(() => {
    if (snapshot.phase === 'finished') return 'settlement';
    if (host) return defaultTab;
    return initialViewer === 'storyteller' || aiHostSettings || speechHost ? 'settings' : 'role';
  });
  const [mobileView, setMobileView] = useState<'table' | 'dynamic'>(() => snapshot.phase === 'setup' && initialViewer !== 'storyteller' && !snapshot.isRoomHost ? 'table' : 'dynamic');
  useEffect(() => {
    if (snapshot.grimoire?.state !== 'viewing') return;
    setStaticTab('status');
    if (isCompactViewport) setMobileView('table');
  }, [snapshot.grimoire?.state]);
  const dynamicTab = liveSettingsOpen ? 'settings' : isCompactViewport && snapshot.viewer === 'spectator' && !['vote', 'chat', 'logs', 'settlement'].includes(requestedDynamicTab) ? 'vote' : requestedDynamicTab;
  const [retainedTabs, setRetainedTabs] = useState<RoomTab[]>([]);
  useEffect(() => {
    if (isCompactViewport || live) setRetainedTabs(previous => previous.includes(dynamicTab) ? previous : [...previous, dynamicTab]);
  }, [isCompactViewport, dynamicTab, live]);
  const viewSettlement = useCallback(() => { setDynamicTab('settlement'); setMobileView('dynamic'); }, []);
  const preferSettings = (snapshot.storytellerKind === 'human' && host) || aiHostSettings || speechHost;
  const storytellerTabs: { id: RoomTab; name: string }[] = [
    { id: 'decisions', name: '能力决策' }, { id: 'vote', name: '提名投票' }, { id: 'chat', name: '聊天室' }, { id: 'logs', name: '全局日志' }, { id: 'settings', name: '对局设置' },
  ];
  const availableTabs: { id: RoomTab; name: string }[] = host
    ? storytellerTabs
    : [{ id: 'role', name: '我的角色' }, { id: 'vote', name: '提名投票' }, { id: 'chat', name: '聊天室' }, { id: 'logs', name: '全局日志' }];
  if (snapshot.storytellerKind === 'ai' && !host) availableTabs.push({ id: 'settings', name: snapshot.storytellerControl?.status === 'failed' ? 'AI 暂停' : 'AI 主持' });
  else if (!host && speechHost) availableTabs.push({ id: 'settings', name: '对局设置' });
  if (snapshot.phase === 'finished') availableTabs.unshift({ id: 'settlement', name: '本局结算' });
  const tabs = live ? liveRoomTabs(snapshot).flatMap(id => availableTabs.filter(tab => tab.id === id)) : availableTabs;
  const visibleDynamicTab = tabs.some(tab => tab.id === (liveSettingsOpen ? requestedDynamicTab : dynamicTab));
  useEffect(() => {
    if (resultKey) viewSettlement();
    else if (preferSettings) setDynamicTab(host ? defaultTab : 'settings');
  }, [snapshot.storytellerKind, preferSettings, host, resultKey, viewSettlement]);
  // 身份变化后原页签可能不再存在（如失去说书人身份后 settings 页签消失），切回当前身份可见的页签，避免右栏空白。
  useEffect(() => { if (!visibleDynamicTab) setDynamicTab(defaultTab); }, [visibleDynamicTab, defaultTab]);

  const staticPanel = useRef<HTMLElement>(null);
  const dynamicPanel = useRef<HTMLElement>(null);
  const staticContent = useRef<HTMLDivElement>(null);
  const dynamicContent = useRef<HTMLDivElement>(null);
  // 选人、复盘和夜间消息都可能请求焦点，只执行最后一次导航。
  const navigationFrame = useRef<number | undefined>(undefined);
  const cancelFocus = useCallback(() => {
    if (navigationFrame.current === undefined) return;
    cancelAnimationFrame(navigationFrame.current);
    navigationFrame.current = undefined;
  }, []);
  function scheduleFocus(focus: () => void) {
    cancelFocus();
    navigationFrame.current = requestAnimationFrame(() => {
      navigationFrame.current = undefined;
      focus();
    });
  }
  useEffect(() => cancelFocus, [cancelFocus]);

  function showDynamic(tab: RoomTab) {
    setLiveSettingsOpen(false);
    setDynamicTab(tab);
    setMobileView('dynamic');
  }
  function showTable(tab?: StaticTab) {
    setLiveSettingsOpen(false);
    if (tab) setStaticTab(tab);
    setMobileView('table');
  }

  return {
    live, isCompactViewport, liveSettingsOpen, setLiveSettingsOpen, speechHost, preferSettings,
    requestedStaticTab, setStaticTab, dynamicTab, setDynamicTab, mobileView, setMobileView,
    tabs, defaultTab, storytellerTabs, retainedTabs, viewSettlement, showDynamic, showTable,
    staticPanel, dynamicPanel, staticContent, dynamicContent, scheduleFocus, cancelFocus,
  };
}
