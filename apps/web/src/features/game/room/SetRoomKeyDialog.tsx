import { useCopy } from '../../../shared/i18n';
import { useState } from 'react';
import { ROOM_KEY_MAX_LENGTH, ROOM_KEY_MIN_LENGTH } from '@ticktale/core';
import { Field } from '../../../shared/ui/Field';
import { Modal } from '../../../shared/ui/Modal';
import { PasswordInput } from '../../../shared/ui/PasswordInput';
import { validateRoomKey } from '../../lobby/validation';

export function SetRoomKeyDialog({ hasKey, busy, onClose, onSubmit }: {
  hasKey?: boolean; busy: boolean; onClose(): void; onSubmit(roomKey: string | null): void;
}) {
  const { t } = useCopy();
  const [draft, setDraft] = useState('');
  const [remove, setRemove] = useState(false);
  const removing = hasKey && remove;
  const invalid = removing ? undefined : validateRoomKey(draft);
  function commit() {
    if (invalid || busy) return;
    onSubmit(removing ? null : draft);
  }
  return <Modal title={hasKey === false ? '设置房间密钥' : '修改房间密钥'} onClose={onClose} footer={<>
    <button type="button" className="button button--secondary" onClick={onClose}>{t('取消')}</button>
    <button type="button" className="button button--primary" disabled={busy || !!invalid} onClick={commit}>{t('保存')}</button>
  </>}>
    {!removing && <Field label={t('房间密钥')} hint={`${ROOM_KEY_MIN_LENGTH}–${ROOM_KEY_MAX_LENGTH} 位字母、数字或常用符号`} error={draft ? invalid : undefined}>
      <PasswordInput autoFocus aria-label={t('房间密钥')} placeholder={t('输入新的房间密钥')}
        autoComplete="off" spellCheck={false} maxLength={ROOM_KEY_MAX_LENGTH} disabled={busy}
        value={draft}
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); commit(); } }} />
    </Field>}
    {hasKey && <label className="checkbox-row"><input type="checkbox" disabled={busy} checked={remove}
      onChange={event => setRemove(event.target.checked)} />{t('移除房间密钥')}</label>}
    <p className="muted">{removing ? '移除后，知道房号的人都可以加入。' : '保存后，新成员需使用新密钥或有效免密邀请加入。'}</p>
    <p className="muted">{t('已发的免密邀请链接将立即失效。现有成员不受影响。')}</p>
  </Modal>;
}
