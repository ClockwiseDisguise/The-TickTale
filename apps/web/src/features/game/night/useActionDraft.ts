import { useEffect, useRef, useState } from 'react';
import type { NightAction, RoomSnapshot } from '../model';
import { remoteWriteBlocked } from '../model';
import { notify } from '../../../shared/ui/useToast';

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
  useEffect(() => {
    sending.current = false;
    setSubmitted(false);
  }, [snapshot.network.commandFailure]);
  useEffect(() => { sending.current = false; setSubmitted(false); }, [action.cardId ?? action.id, action.decision?.id, action.revision]);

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
  const removedDraft = useRef<string[] | undefined>(undefined);
  const { blocked, submit, submitted } = useActionSubmission(action, snapshot);
  const allowed = action.canAnswer !== false && action.decision?.canAnswer !== false;
  const frozen = submitted || action.cardStage === 'submitting' || action.cardStage === 'accepted' || action.cardStage === 'completed';
  const picks = frozen ? draft ?? initial : allowed ? [...new Set((draft ?? []).filter(id => eligible.includes(id)))].slice(0, max) : [];
  const removed = !frozen && draft !== undefined && (picks.length !== draft.length || !allowed);
  useEffect(() => {
    if (removed && !submitted && removedDraft.current !== draft) {
      removedDraft.current = draft;
      setDraft(current => current === draft ? (picks.length ? picks : undefined) : current);
      notify('可选范围已更新，已清除失效的选择。', 'info');
    }
  }, [removed, submitted, picks.join('|')]);

  function choose(ids: string[]) {
    if (blocked) return;
    setDraft(ids);
  }

  function restore() {
    if (blocked) return;
    setDraft(draft);
  }

  return { picks, choose, restore, submit, blocked, hasChoice: draft !== undefined && !removed,
    submittedPicks: frozen ? draft ?? initial : undefined };
}
