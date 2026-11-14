import { useEffect, useRef, useState } from 'react';
import type { NightAction, RoomSnapshot } from '../model';
import { remoteWriteBlocked } from '../model';

function sanitizePicks(picks: string[], eligible: string[], slotCount: number) {
  const used = new Set<string>();
  const valid = (slotCount ? picks.slice(0, slotCount) : picks).map(id => {
    if (!eligible.includes(id) || used.has(id)) return '';
    used.add(id); return id;
  });
  return slotCount ? valid : valid.filter(Boolean);
}

/** A stale picker cannot restore choices outside the latest decision permission. */
export function useActionDraft(action: NightAction, snapshot: RoomSnapshot, eligible: string[], initial: string[] = [], slotCount = 0) {
  const [draft, setDraft] = useState({ id: action.id, picks: initial, notice: '' });
  const [submitted, setSubmitted] = useState(false);
  const latest = useRef({ id: action.id, eligible, allowed: action.canAnswer !== false, slotCount });
  latest.current = { id: action.id, eligible, allowed: action.canAnswer !== false, slotCount };
  const valid = draft.id === action.id && action.canAnswer !== false ? sanitizePicks(draft.picks, eligible, slotCount) : [];
  const removed = draft.picks.filter(Boolean).length !== valid.filter(Boolean).length;
  useEffect(() => {
    if (draft.id !== action.id) { setDraft({ id: action.id, picks: initial, notice: '' }); setSubmitted(false); }
    else if (removed) setDraft({ ...draft, picks: valid, notice: '可选范围已更新，已清除失效的选择。' });
  }, [action.id, eligible.join('|'), action.canAnswer, slotCount]);
  useEffect(() => { if (snapshot.network.error) setSubmitted(false); }, [snapshot.network.error]);
  function choose(picks: string[]) {
    const current = latest.current;
    if (current.id !== action.id || !current.allowed) return;
    const valid = sanitizePicks(picks, current.eligible, current.slotCount);
    setDraft({ id: action.id, picks: valid, notice: picks.filter(Boolean).length !== valid.filter(Boolean).length ? '可选范围已更新，已清除失效的选择。' : '' });
  }
  function submit(send: () => boolean) {
    if (submitted || remoteWriteBlocked(snapshot) || !latest.current.allowed) return;
    if (send()) setSubmitted(true);
  }
  return { picks: valid, choose, submit, blocked: submitted || remoteWriteBlocked(snapshot) || action.canAnswer === false,
    notice: removed ? '可选范围已更新，已清除失效的选择。' : draft.notice };
}
