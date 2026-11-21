import { useEffect, useRef, useState } from 'react';
import { CHAT_PAGE_SIZE, type ChatEntryDto, type ChatViewDto } from '@ticktale/protocol';
import { chatPeer, type RoomChat } from './transport';

/** Only the visible conversation owns a history reader. Late pages from a closed reader are discarded. */
export function useChatHistory(chat: RoomChat, gameId: string, self: string, peer: string | null, connected: boolean) {
  const [entries, setEntries] = useState<ChatEntryDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [initialized, setInitialized] = useState(false);
  const [error, setError] = useState('');
  const controls = useRef<{ refresh(): void; older(): void } | null>(null);
  useEffect(() => {
    if (!connected) return;
    let closed = false;
    let busy = false;
    let refreshAgain = false;
    let head = 0;
    let first = 0;
    const messages = new Map<number, ChatEntryDto>();
    const publish = () => {
      const ordered = [...messages.values()].sort((a, b) => a.seq - b.seq);
      first = ordered[0]?.seq ?? 0;
      setEntries(previous => previous.length === ordered.length && previous.every((entry, index) => entry === ordered[index]) ? previous : ordered);
    };
    function merge(page: ChatViewDto) {
      if (page.gameId !== gameId || (page.channel === 'direct' ? page.peerAccountId : null) !== peer)
        throw new Error('频道已变更，请重新加载聊天记录');
      for (const entry of page.entries) {
        const partner = chatPeer({ gameId, channel: page.channel, entry }, self);
        if (partner !== undefined && (partner?.accountId ?? null) === peer) messages.set(entry.seq, entry);
      }
    }
    async function read(older = false) {
      if (busy) { if (!older) refreshAgain = true; return; }
      busy = true;
      setLoading(true);
      setLoadingOlder(older);
      setError('');
      try {
        const offset = older ? Math.max(0, first - 1 - CHAT_PAGE_SIZE) : head;
        let page = await chat.history(peer, offset);
        if (closed) return;
        // Forward-only API: jump to the latest page on a long backlog. Older pages are loaded on demand.
        if (!older && page.hasMore) {
          page = await chat.history(peer, Math.max(0, page.head - CHAT_PAGE_SIZE));
          if (closed) return;
          for (const seq of messages.keys()) if (seq < (page.entries[0]?.seq ?? 1)) messages.delete(seq);
        }
        merge(page);
        if (!older) head = Math.max(head, page.entries.at(-1)?.seq ?? 0);
        publish();
        setInitialized(true);
      } catch (cause) {
        if (!closed) setError(cause instanceof Error ? cause.message : '读取聊天记录失败');
      } finally {
        busy = false;
        if (!closed) {
          setLoading(false);
          setLoadingOlder(false);
          if (refreshAgain) { refreshAgain = false; void read(); }
        }
      }
    }
    const unsubscribe = chat.subscribe(event => {
      if (event.gameId !== gameId) return;
      const partner = chatPeer(event, self);
      if (partner === undefined || (partner?.accountId ?? null) !== peer) return;
      messages.set(event.entry.seq, event.entry);
      if (event.entry.seq === head + 1) head++;
      else if (event.entry.seq > head + 1) void read();
      publish();
    });
    controls.current = { refresh: () => { void read(); }, older: () => { void read(true); } };
    void read();
    return () => { closed = true; unsubscribe(); controls.current = null; };
  }, [chat, gameId, self, peer, connected]);
  const initialLoading = connected && !initialized && entries.length === 0 && !error;
  return { entries, loading, loadingOlder, initialLoading, error, refresh: () => controls.current?.refresh(), older: () => controls.current?.older() };
}
