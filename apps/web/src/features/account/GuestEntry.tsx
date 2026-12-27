import { Field } from '../../shared/ui/Field';
import { allowPageAutoFocus } from '../../shared/mobileInput';
import { validateDisplayName } from './validation';

export function GuestNameField({ value, onChange }: { value: string; onChange(value: string): void }) {
  return <Field label="昵称" hint="游客对局不计入正式战绩。管理员可查看房间操作和对局复盘，包括角色、游戏事件和公开聊天。记录保留 90 天。" error={value ? validateDisplayName(value) : undefined}>
    <input name="displayName" autoComplete="nickname" placeholder="希望大家如何称呼你" maxLength={24}
      autoFocus={allowPageAutoFocus()} value={value} onChange={event => onChange(event.target.value)} />
  </Field>;
}
