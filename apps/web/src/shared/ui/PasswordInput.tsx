import { useState } from 'react';
import type { InputHTMLAttributes } from 'react';
import { useCopy } from '../i18n';
import { Eye, EyeOff } from 'lucide-react';

export function PasswordInput(props: InputHTMLAttributes<HTMLInputElement>) {
  const { common } = useCopy();
  const [visible, setVisible] = useState(false);
  return <span className="password-input"><input {...props} type={visible ? 'text' : 'password'} />
    <button type="button" className="icon-button" aria-label={visible ? common.hidePassword : common.showPassword} aria-pressed={visible} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={18} /> : <Eye size={18} />}</button>
  </span>;
}
