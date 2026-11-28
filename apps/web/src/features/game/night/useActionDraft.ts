import { useEffect, useRef, useState } from 'react';
import type { NightAction, RoomSnapshot } from '../model';
import { remoteWriteBlocked } from '../model';

export function useActionSubmission(action: NightAction, snapshot: RoomSnapshot) {
  const [submitted, setSubmitted] = useState(false);
  const sending = useRef(false);
  const blocked = submitted || remoteWriteBlocked(snapshot) || action.canAnswer === false || action.decision?.canAnswer === false;
  useEffect(() => {
    if (snapshot.network.error) {
      sending.current = false;
      setSubmitted(false);
    }
  }, [snapshot.network.error]);

  function submit(send: () => boolean) {
    if (sending.current || blocked) return;
    sending.current = true;
    try {
      const accepted = send();
      setSubmitted(accepted);
      sending.current = accepted;
    } catch (error) {
      sending.current = false;
      throw error;
    }
  }
  return { blocked, submit, submitted };
}

/** Keep live draft picks local until final submission, including retry and cancellation state. */
export function useActionDraft(action: NightAction, snapshot: RoomSnapshot, eligible: string[], initial: string[] = [], max = Infinity) {
  const [draft, setDraft] = useState<string[] | undefined>(initial.length ? initial : undefined);
  const [notice, setNotice] = useState('');
  const { blocked, submit, submitted } = useActionSubmission(action, snapshot);
  const allowed = action.canAnswer !== false && action.decision?.canAnswer !== false;
  const picks = allowed ? [...new Set((draft ?? []).filter(id => eligible.includes(id)))].slice(0, max) : [];
  const removed = draft !== undefined && (picks.length !== draft.length || !allowed);
  useEffect(() => {
    if (removed && !submitted) {
      setDraft(current => current === draft ? (picks.length ? picks : undefined) : current);
      setNotice('可选范围已更新，已清除失效的选择。');
    }
  }, [removed, submitted, picks.join('|')]);

  function choose(ids: string[]) {
    if (blocked) return;
    setDraft(ids);
    setNotice('');
  }

  function restore() {
    if (blocked) return;
    setDraft(draft);
    setNotice(notice);
  }

  return { picks, choose, restore, submit, blocked, notice, hasChoice: draft !== undefined && !removed,
    submittedPicks: submitted && action.decision?.canAnswer !== false ? draft ?? [] : undefined };
}
