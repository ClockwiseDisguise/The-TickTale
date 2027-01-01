import { useCopy } from '../../shared/i18n';
import { useRef, useState, type ReactNode } from 'react';
import { FileUp } from 'lucide-react';
import { publicRoleDescription, roleCategoryNames, type Category } from '@ticktale/content/roles';
import { Modal } from '../../shared/ui/Modal';
import { MAX_SCRIPT_BYTES, parseScriptJson, type ScriptRoster } from './scriptJson';
import './script-json.css';

type Props = {
  busy?: boolean;
  available(id: string): boolean;
  onClose(): void;
} & (
  | { mode?: 'workshop' | 'replace'; onImport(script: ScriptRoster): void }
  | { mode: 'room'; actions(script?: ScriptRoster): ReactNode }
);

export function ScriptJsonImport(props: Props) {
  const { t } = useCopy();
  const { available, onClose, busy } = props;
  const workshop = !props.mode || props.mode === 'workshop';
  const picker = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [filename, setFilename] = useState('');
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<ReturnType<typeof parseScriptJson>>();
  const [keepUnavailable, setKeepUnavailable] = useState(false);
  const [matchNames, setMatchNames] = useState(false);
  const roster = matchNames && preview?.byName ? preview.byName : preview;
  const usable = roster?.roles.filter(available) ?? [];
  const descriptions = usable.map(publicRoleDescription);
  const unavailable = roster?.roles.filter(id => !available(id)) ?? [];
  const roles = roster && keepUnavailable ? roster.roles : usable;

  function read(text: string, source = '') {
    setFilename(source);
    setInput(text);
    setPreview(undefined);
    setError('');
    setKeepUnavailable(false);
    setMatchNames(false);
    if (!source && !text.trim()) return;
    try { setPreview(parseScriptJson(text, source)); }
    catch (failure) { setError(failure instanceof Error ? failure.message : '无法识别这份剧本。'); }
  }

  function loadFile(file: File) {
    read('');
    if (file.size > MAX_SCRIPT_BYTES) { setError('剧本文件不能超过 1 MB。'); return; }
    setReading(true);
    const reader = new FileReader();
    reader.onload = () => read(String(reader.result), file.name);
    reader.onerror = () => setError('文件读取失败，请重新选择文件或粘贴 JSON。');
    reader.onloadend = () => setReading(false);
    reader.readAsText(file);
  }

  const draft = preview && !reading ? { name: preview.name, roles } : undefined;
  return <Modal title="导入剧本 JSON" onClose={onClose} dismissible={!busy}
    footer={props.mode === 'room' ? props.actions(draft) : <>
    <button type="button" className="button button--ghost" onClick={onClose}>{t('取消')}</button>
    <button type="button" className="button button--primary" disabled={!roles.length || reading}
      onClick={() => {
        if (!draft) return;
        props.onImport(draft);
        onClose();
      }}>{workshop ? '导入为新剧本' : '替换当前选角'}</button>
  </>}>
    <div className="script-json" inert={busy}>
      <p className="muted">选择剧本文件或粘贴 JSON，支持角色 ID 和中英文角色名。{workshop
        ? '导入后可继续编辑，保存时才会加入剧本库。'
        : props.mode === 'replace' && '确认后会替换编辑器里的选角，应用后才会改变本局。'}</p>
      <div className="button-row">
        <input type="file" hidden ref={picker} accept=".json,application/json" aria-label="剧本 JSON 文件"
          onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) loadFile(file);
          }} />
        <button type="button" className="button button--secondary" disabled={reading} onClick={() => picker.current?.click()}>
          <FileUp size={16} />{reading ? '读取中…' : '选择文件'}
        </button>
        <span className="muted">{filename || '.json · 最大 1 MB'}</span>
      </div>
      <textarea aria-label="粘贴剧本 JSON" placeholder={'例如 [{"id":"chef"},{"id":"imp"}]'} spellCheck={false}
        rows={3} value={input} disabled={reading} onChange={event => read(event.target.value, event.target.value ? filename : '')} />
      {error && <p role="alert" className="inline-error">{error}</p>}
      {preview && roster && <>
        <div className="script-json__roster">
          <strong role="status">{preview.name || t('未命名剧本')} · 将导入 {roles.length} 名角色</strong>
          {(Object.keys(roleCategoryNames) as Category[]).map(category => {
            const group = descriptions.filter(role => role?.category === category);
            return group.length > 0 && <div key={category}>
              <b style={{ color: `var(--faction-${category})` }}>{roleCategoryNames[category]} {group.length}</b>
              <span>{group.map(role => role?.name).join('、')}</span>
            </div>;
          })}
          {roster.duplicates > 0 && <p className="muted">已合并 {roster.duplicates} 个重复项。</p>}
          {!!preview.ignoredRules && <p className="muted">已略过 {preview.ignoredRules} 条相克或特殊规则，开局使用本站规则。</p>}
        </div>
        {preview.byName && <div className="script-json__warning">
          <label><input type="checkbox" checked={matchNames} onChange={event => setMatchNames(event.target.checked)} />
            按名称匹配 {preview.byName.matches.length} 个未识别的 ID，使用本站角色能力</label>
          <details>
            <summary>查看 ID 与角色的对应关系</summary>
            <p>{preview.byName.matches.map(([id, target]) => `${id} → ${publicRoleDescription(target)?.name}`).join('、')}</p>
          </details>
        </div>}
        {unavailable.length > 0 && <div className="script-json__warning">
          <p>{keepUnavailable ? '无法上场' : '将跳过'} {unavailable.length} 个不可用角色（{unavailable.map(id => publicRoleDescription(id)?.name ?? id).join('、')}）</p>
          {workshop && <label><input type="checkbox" checked={keepUnavailable}
            onChange={event => setKeepUnavailable(event.target.checked)} />保留这些角色以便导出，移除后才能开局</label>}
        </div>}
      </>}
    </div>
  </Modal>;
}
