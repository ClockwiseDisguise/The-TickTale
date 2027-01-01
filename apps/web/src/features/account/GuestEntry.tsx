import { useCopy } from '../../shared/i18n';
import { Field } from '../../shared/ui/Field';
import { allowPageAutoFocus } from '../../shared/mobileInput';
import { validateDisplayName } from './validation';

export function GuestNameField({ value, onChange }: { value: string; onChange(value: string): void }) {
  const { common, room } = useCopy();
  return <Field label={common.nickname} hint={room.guestInfo} error={value ? validateDisplayName(value) : undefined}>
    <input name="displayName" autoComplete="nickname" placeholder={common.namePlaceholder} maxLength={24}
      autoFocus={allowPageAutoFocus()} value={value} onChange={event => onChange(event.target.value)} />
  </Field>;
}
