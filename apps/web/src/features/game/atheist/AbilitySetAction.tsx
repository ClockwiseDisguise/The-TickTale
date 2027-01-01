import { useCopy } from '../../../shared/i18n';
import { useState } from 'react';
import { Check, ListChecks, X } from 'lucide-react';
import { storytellerAbilityNotes } from '@ticktale/characters/reference';
import { roleById } from '../../../shared/roles/catalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { Modal } from '../../../shared/ui/Modal';
import type { NightAction, RoomSnapshot } from '../model';
import { ActionFrame } from '../night/ActionFrame';
import { useActionSubmission } from '../night/useActionDraft';
import type { SendCommand } from '../panels/types';
import type { RoomTime } from '../roomTime';
import { AbilityLibrary } from '../selection/AbilityLibrary';
import { FactionRoleName } from '../text/GameText';
import './ability-set.css';

function AbilityDialog({ snapshot, allowed, initial, close, apply }: {
  snapshot: RoomSnapshot; allowed: string[]; initial: string[]; close(): void; apply(ids: string[]): void;
}) {
  const { t } = useCopy();
  const [draft, setDraft] = useState(initial);
  const [focus, setFocus] = useState(initial[0]);
  function toggle(id: string) {
    setFocus(id);
    setDraft(prev => prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]);
  }
  return <Modal title="选择邪恶能力" period="night" onClose={close}
    footer={<div className="ability-picker__footer">
      <div className="ability-picker__preview" aria-live="polite">
        {focus ? <>
          <strong><FactionRoleName id={focus} /> · {draft.includes(focus) ? t('已选') : '未选'}</strong>
          <span>{storytellerAbilityNotes[focus] ?? roleById(focus)?.text}</span>
        </> : <span>可多选。只列出说书人可以使用的能力。</span>}
      </div>
      <button type="button" className="button button--primary" onClick={() => apply(draft)}>
        <Check size={16} />完成选择（{draft.length}）
      </button>
    </div>}>
    <AbilityLibrary script={snapshot.script?.roles ?? []} eligible={allowed} selected={draft}
      categories={['minion', 'demon']} onPick={toggle} />
  </Modal>;
}

export function AbilitySetAction({ action, snapshot, send, now }: {
  action: NightAction; snapshot: RoomSnapshot; send: SendCommand; now: RoomTime;
}) {
  const form = action.decision!.abilitySet!;
  const submission = useActionSubmission(action, snapshot);
  const [picks, setPicks] = useState(form.selected);
  const [open, setOpen] = useState(false);
  const changed = picks.length !== form.selected.length || picks.some(id => !form.selected.includes(id));
  const submit = (answer: string[]) => submission.submit(() => send({ type: 'answer', actionId: action.id, answer }));
  return <ActionFrame action={action} snapshot={snapshot} now={now} submitted={submission.submitted} contentMode="editor"
    footer={<>
      {changed && <button type="button" className="button button--secondary" disabled={submission.blocked}
        onClick={() => setPicks(form.selected)}>撤销调整</button>}
      <button type="button" className="button button--primary" disabled={submission.blocked}
        onClick={() => submit(changed ? picks : form.selected)}>{changed ? '确认调整' : form.selected.length ? '保持不变' : '本夜不选能力'}</button>
    </>}>
    <div className="ability-set">
      <p>能力按各自的夜序行动，持续到下一夜。保留的能力会延续当前进度。</p>
      {picks.length > 0 && <ul aria-label="已选能力">
        {picks.map(id => {
          const role = roleById(id);
          if (!role) return null;
          return <li key={id}>
            <RoleIcon role={role} size={36} />
            <div><strong><FactionRoleName id={id} /></strong><small>{storytellerAbilityNotes[id]}</small></div>
            <button type="button" className="ability-set__remove" aria-label={'移除' + role.name}
              disabled={submission.blocked} onClick={() => setPicks(picks.filter(item => item !== id))}><X size={16} /></button>
          </li>;
        })}
      </ul>}
      <div className="ability-set__controls">
        <button type="button" className="button button--secondary" aria-haspopup="dialog" disabled={submission.blocked}
          onClick={() => setOpen(true)}><ListChecks size={17} />{picks.length ? '调整能力' : '选择能力'}</button>
        {picks.length > 1 && <button type="button" className="button button--secondary" disabled={submission.blocked}
          onClick={() => setPicks([])}>清空</button>}
      </div>
    </div>
    {open && !submission.blocked && <AbilityDialog snapshot={snapshot} allowed={form.allowedRoleIds} initial={picks}
      close={() => setOpen(false)} apply={ids => { setPicks(ids); setOpen(false); }} />}
  </ActionFrame>;
}
