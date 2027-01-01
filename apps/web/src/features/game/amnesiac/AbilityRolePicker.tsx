import { useCopy } from '../../../shared/i18n';
import { useId, useState } from 'react';
import { BookOpen, Check } from 'lucide-react';
import { CATEGORY_NAMES, ROLES, roleById, type Role } from '../../../shared/roles/catalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { Modal } from '../../../shared/ui/Modal';
import type { NightAction, RoomSnapshot } from '../model';
import { FactionRoleName } from '../text/GameText';
import { AbilityLibrary } from '../selection/AbilityLibrary';
import './amnesiac.css';

type Props = {
  snapshot: Pick<RoomSnapshot, 'script' | 'phase'>;
  label: string;
  disabled?: boolean;
  selected?: string;
  eligible?: readonly string[];
  onChange(role: Pick<Role, 'id' | 'name'>): void;
};

const publicRoles = ROLES.map(role => role.id);

export function hiddenAbilityPicker(snapshot: RoomSnapshot, action: NightAction) {
  const decision = action.decision;
  if (snapshot.viewer === 'storyteller' && decision?.kind === 'storyteller' && decision.type === 'chooseRole'
    && (decision.roleId ?? action.roleId).toLowerCase() === 'amnesiac') {
    return { snapshot, label: '选择隐藏能力', eligible: action.eligibleRoles };
  }
}

export function AbilityRolePicker(props: Props) {
  const { t } = useCopy();
  const [open, setOpen] = useState(false);
  const selectionId = useId();
  const selected = roleById(props.selected);
  return <>
    <button type="button" className="button button--secondary ability-picker-trigger" aria-haspopup="dialog"
      aria-label={props.label} aria-describedby={selected ? selectionId : undefined}
      disabled={props.disabled || props.eligible?.length === 0} onClick={() => setOpen(true)}>
      {selected ? <><RoleIcon role={selected} size={36} /><span id={selectionId}>{selected.name}</span>{t('更换')}</>
        : <><BookOpen size={18} />{props.label}</>}
    </button>
    {selected && <p className="amnesiac-ability" aria-live="polite">{selected.text}</p>}
    {open && <AbilityDialog {...props} close={() => setOpen(false)} />}
  </>;
}

function AbilityDialog({ snapshot, eligible = publicRoles, selected, disabled, label, onChange, close }: Props & { close(): void }) {
  const { t } = useCopy();
  const candidates = eligible.filter(id => roleById(id)?.id !== 'Amnesiac');
  const [draft, setDraft] = useState(() => candidates.find(id => roleById(id)?.id === roleById(selected)?.id));
  const pick = candidates.includes(draft ?? '') ? roleById(draft) : undefined;
  function confirm() {
    if (disabled || !pick || !draft) return;
    onChange({ id: draft, name: pick.name });
    close();
  }
  return <Modal title={label} period={snapshot.phase === 'day' ? 'day' : 'night'} onClose={close}
    footer={<div className="ability-picker__footer">
      <div className="ability-picker__preview" aria-live="polite">
        {pick ? <>
          <strong><FactionRoleName id={pick.id} /> · {CATEGORY_NAMES[pick.category]}</strong>
          <span>{pick.text}</span>
        </> : <span>点选角色查看能力</span>}
      </div>
      <button type="button" className="button button--primary" disabled={disabled || !pick} onClick={confirm}>
        <Check size={16} />{t('确认选择')}
      </button>
    </div>}>
    <AbilityLibrary script={snapshot.script?.roles ?? []} eligible={candidates} selected={draft ? [draft] : []} onPick={setDraft} />
  </Modal>;
}
