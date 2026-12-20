import { useCallback, useEffect, useRef, useState } from 'react';
import type { Conversations, VoiceOperation } from '@ticktale/protocol/voice';
import { notify } from '../../../shared/ui/useToast';
import { VoiceSignal } from './signal';

type Action = Extract<VoiceOperation, { action: 'invite' | 'accept' | 'end' }>;

// No audio device, media transport or capacity is acquired just to receive an invitation.
export function useConversations(roomId: string, enabled: boolean) {
  const [state, setState] = useState<Conversations>();
  const current = useRef<VoiceSignal | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let timer: number;
    function connect() {
      const lost = () => {
        if (current.current !== ws) return;
        current.current = null;
        ws.close();
        setState(undefined);
        timer = window.setTimeout(connect, 4000);
      };
      const ws = new VoiceSignal(event => {
        if (current.current !== ws || event.type !== 'conversations') return;
        setState(event);
        if (event.notice) notify(event.notice);
      }, lost);
      current.current = ws;
      void ws.request({ action: 'watch', roomId }).catch(lost);
    }
    connect();
    return () => {
      clearTimeout(timer);
      current.current?.close();
      current.current = null;
      setState(undefined);
    };
  }, [roomId, enabled]);

  const send = useCallback(async (action: Action, quiet = false) => {
    const ws = current.current;
    if (!ws) return;
    try {
      const { error } = await ws.request(action);
      if (error && !quiet && current.current === ws) notify(String(error), 'error');
    } catch {
      if (current.current === ws && !quiet) notify('语音请求未送达，请检查连接', 'error');
    }
  }, []);
  const call = enabled ? state?.call : undefined;
  const privateId = call && (call.stage === 'active' || call.stage === 'connecting') ? call.id : undefined;
  return { send, call, privateId, ready: !!state && enabled, pairs: enabled ? state?.pairs : undefined };
}
