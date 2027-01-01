import { useCopy } from '../../../shared/i18n';
import { useState } from 'react';
import { ROOM_TITLE_MAX_CODE_POINTS } from '@ticktale/core';
import { Field } from '../../../shared/ui/Field';
import { Modal } from '../../../shared/ui/Modal';
import { validateRoomTitle } from '../../lobby/validation';

export function RenameRoomDialog({ title, busy, onClose, onSubmit }: {
  title: string; busy: boolean; onClose(): void; onSubmit(title: string): void;
}) {
  const { t } = useCopy();
  const [draft, setDraft] = useState(title);
  const next = draft.trim();
  const invalid = validateRoomTitle(next);
  function commit() {
    if (invalid) return;
    if (next === title) { onClose(); return; }
    onSubmit(next);
  }
  return <Modal title={t('修改房间名称')} onClose={onClose} footer={<>
    <button type="button" className="button button--secondary" onClick={onClose}>{t('取消')}</button>
    <button type="button" className="button button--primary" disabled={busy || !!invalid} onClick={commit}>{t('保存')}</button>
  </>}>
    <Field label={t('房间名称')} hint={`1–${ROOM_TITLE_MAX_CODE_POINTS} 个字符，与创建房间时一致`}>
      <input autoFocus aria-label={t('房间名称')} value={draft} maxLength={ROOM_TITLE_MAX_CODE_POINTS} disabled={busy}
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); commit(); } }} />
    </Field>
  </Modal>;
}
