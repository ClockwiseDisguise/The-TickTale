import { useEffect, useRef, useState } from 'react';
import type { NightAction, RoomSnapshot } from '../model';
import { remoteWriteBlocked } from '../model';

/** A stale picker cannot restore choices outside the latest decision permission. */
export function useActionDraft(action: NightAction, snapshot: RoomSnapshot, eligible: string[], initial: string[] = []) {
  const [draft, setDraft] = useState({ id: action.id, picks: initial, notice: '' });
  const [submitted, setSubmitted] = useState(false);
  const latest = useRef({ id: action.id, eligible, allowed: action.canAnswer !== false });
  latest.current = { id: action.id, eligible, allowed: action.canAnswer !== false };
  const valid = draft.id === action.id && action.canAnswer !== false ? draft.picks.filter(id => eligible.includes(id)) : [];
  const removed = draft.picks.length !== valid.length;
  useEffect(() => {
    if (draft.id !== action.id) { setDraft({ id: action.id, picks: initial, notice: '' }); setSubmitted(false); }
    else if (removed) setDraft({ ...draft, picks: valid, notice: '可选范围已更新，已清除失效的选择。' });
  }, [action.id, eligible.join('|'), action.canAnswer]);
  useEffect(() => { if (snapshot.network.error) setSubmitted(false); }, [snapshot.network.error]);
  function choose(picks: string[]) {
    const current = latest.current;
    if (current.id !== action.id || !current.allowed) return;
    setDraft({ id: action.id, picks: picks.filter(id => current.eligible.includes(id)), notice: picks.some(id => !current.eligible.includes(id)) ? '可选范围已更新，已清除失效的选择。' : '' });
  }
  function submit(send: () => boolean) {
    if (submitted || remoteWriteBlocked(snapshot) || !latest.current.allowed) return;
    if (send()) setSubmitted(true);
  }
  return { picks: valid, choose, submit, blocked: submitted || remoteWriteBlocked(snapshot) || action.canAnswer === false,
    notice: removed ? '可选范围已更新，已清除失效的选择。' : draft.notice };
}
