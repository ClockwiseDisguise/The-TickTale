import { useCopy } from '../../shared/i18n';
import { useMemo, useState } from 'react';
import { Upload } from 'lucide-react';
import { POOL_DESCRIPTION_MAX, type CustomScriptDto } from '@ticktale/protocol';
import { isVisibleText, scriptFeasibility } from '@ticktale/core';
import { HttpFailure } from '../../shared/http';
import { Field } from '../../shared/ui/Field';
import { Modal } from '../../shared/ui/Modal';
import { notify } from '../../shared/ui/useToast';
import { unavailableRoles, workshopRegistry } from './roles';
import { playerCountLabel } from './ScriptHints';
import { scriptsApi } from './transport';

export function PublishScript({ script, onClose, onDone }: { script: CustomScriptDto; onClose(): void; onDone(): void }) {
  const { t } = useCopy();
  const current = script.publication;
  const updating = current?.status === 'published';
  const [description, setDescription] = useState(current?.description ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const text = description.trim().normalize('NFC');
  const invalid = !!text && !isVisibleText(text, POOL_DESCRIPTION_MAX);
  const unavailable = unavailableRoles(script.roles);
  const counts = useMemo(() => unavailable.length ? [] : scriptFeasibility(script, workshopRegistry).players
    .filter(p => p.playable || p.manualOnly).map(p => p.players), [script, unavailable.length]);
  const problem = unavailable.length ? '请先移除不可用角色，如「' + unavailable[0]!.name + '」。'
    : !counts.length ? '暂时没有可用人数，请先在编辑器里检查开局配比。' : '';
  async function publish() {
    if (busy || problem || invalid) return;
    setBusy(true);
    setError('');
    try {
      await scriptsApi.poolAction({
        action: 'publish', sourceId: script.id, sourceUpdatedAt: script.updatedAt,
        previous: current?.revision ?? 0, restoring: current?.status === 'withdrawn', description: text,
      });
      notify(updating ? '公共版已更新' : '已发布到公共共享池', 'success');
      onDone();
    } catch (failure) {
      setError(failure instanceof HttpFailure && failure.code === 'version-conflict' ? '剧本已经变动，请关闭后刷新剧本库，再核对内容。'
        : failure instanceof Error ? failure.message : '发布失败，请重试。');
      setBusy(false);
    }
  }
  return <Modal title={updating ? '更新公共版' : '发布到公共共享池'} onClose={onClose} dismissible={!busy} footer={<>
    <button type="button" className="button button--ghost" disabled={busy} onClick={onClose}>{t('取消')}</button>
    <button type="button" className="button button--primary" disabled={busy || !!problem || invalid} onClick={() => void publish()}>
      <Upload size={16} />{busy ? '正在发布…' : updating ? '确认更新' : '确认发布'}
    </button>
  </>}>
    <div className="publication-form">
      <div><h3>{script.name}</h3>
        <p className="muted">{script.roles.length} 名角色 · {playerCountLabel(counts) || t('暂无可用人数')} · 原作者 {script.origin?.author ?? script.creatorDisplayName ?? '已注销账号'}</p>
      </div>
      {problem ? <p role="alert" className="inline-error">{problem}</p> : <>
        <Field label="剧本简介（选填）" hint={`${[...text].length} / ${POOL_DESCRIPTION_MAX} 字`}
          error={invalid ? '请用一行文字介绍剧本，最多 160 字。' : undefined}>
          <textarea rows={3} value={description} disabled={busy} placeholder="介绍核心角色、适合人数或主持建议"
            onChange={event => setDescription(event.target.value)} />
        </Field>
        <p>所有人（含游客）都能看到你的昵称、剧本、署名和简介。登录用户可以收录并编辑副本。</p>
        <p className="muted">{updating ? '本次更新会替换公共版，已收录的旧版不变。' : '以后修改个人剧本不会自动更新公共版。可在「公共共享池 → 我的发布」撤回。'}</p>
      </>}
      {error && <p className="inline-error" role="alert">{error}</p>}
    </div>
  </Modal>;
}
