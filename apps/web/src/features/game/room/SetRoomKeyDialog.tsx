import { useState } from 'react';
import { Field } from '../../../shared/ui/Field';
import { Modal } from '../../../shared/ui/Modal';
import { PasswordInput } from '../../../shared/ui/PasswordInput';
import { validateRoomKey } from '../../lobby/validation';

export function SetRoomKeyDialog({ busy, onClose, onSubmit }: {
  busy: boolean; onClose(): void; onSubmit(roomKey: string): void;
}) {
  const [draft, setDraft] = useState('');
  const invalid = validateRoomKey(draft);
  function commit() {
    if (invalid) return;
    onSubmit(draft);
  }
  return <Modal title="修改房间密钥" onClose={onClose} footer={<>
    <button type="button" className="button button--secondary" onClick={onClose}>取消</button>
    <button type="button" className="button button--primary" disabled={busy || !!invalid} onClick={commit}>保存</button>
  </>}>
    <Field label="房间密钥" hint="4–16 位字母、数字或常用符号" error={draft ? invalid : undefined}>
      <PasswordInput autoFocus aria-label="房间密钥" placeholder="输入新的房间密钥"
        autoComplete="off" spellCheck={false} maxLength={16} disabled={busy}
        value={draft}
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); commit(); } }} />
    </Field>
    <p className="muted">修改后，新成员需使用新密钥加入；已在房间内的成员不受影响。</p>
  </Modal>;
}
