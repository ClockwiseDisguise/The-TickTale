import { useRef, useState } from 'react';
import { FileUp } from 'lucide-react';
import { publicRoleDescription, roleCategoryNames, type Category } from '@ticktale/content/roles';
import { Modal } from '../../shared/ui/Modal';
import { MAX_SCRIPT_BYTES, parseScriptJson, type ScriptRoster } from './scriptJson';
import './script-json.css';

type Props = {
  guest?: boolean;
  available(id: string): boolean;
  onImport(script: ScriptRoster): void;
  onClose(): void;
};

export function ScriptJsonImport({ guest, available, onImport, onClose }: Props) {
  const picker = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [filename, setFilename] = useState('');
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<ReturnType<typeof parseScriptJson>>();
  const [keepUnavailable, setKeepUnavailable] = useState(false);
  const usable = preview?.roles.filter(available) ?? [];
  const descriptions = usable.map(publicRoleDescription);
  const unavailable = preview?.roles.filter(id => !available(id)) ?? [];
  const roles = preview && keepUnavailable ? preview.roles : usable;

  function read(text: string, source = '') {
    setFilename(source);
    setInput(text);
    setPreview(undefined);
    setError('');
    setKeepUnavailable(false);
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

  return <Modal title="导入剧本 JSON" onClose={onClose} footer={<>
    <button type="button" className="button button--ghost" onClick={onClose}>取消</button>
    <button type="button" className="button button--primary" disabled={!roles.length || reading}
      onClick={() => {
        if (!preview) return;
        onImport({ name: preview.name, roles });
        onClose();
      }}>{guest ? '替换当前选角' : '导入为新剧本'}</button>
  </>}>
    <div className="script-json">
      <p className="muted">选择集石剧本工具导出的文件，或粘贴角色数组。{guest
        ? '确认后会替换编辑器里的选角，应用后才会改变本局。'
        : '导入后可继续编辑，保存时才会加入剧本库。'}</p>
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
      {preview && <>
        <div className="script-json__roster">
          <strong role="status">{preview.name || '未命名剧本'} · 将导入 {roles.length} 名角色</strong>
          {(Object.keys(roleCategoryNames) as Category[]).map(category => {
            const group = descriptions.filter(role => role?.category === category);
            return group.length > 0 && <div key={category}>
              <b style={{ color: `var(--faction-${category})` }}>{roleCategoryNames[category]} {group.length}</b>
              <span>{group.map(role => role?.name).join('、')}</span>
            </div>;
          })}
          {preview.duplicates > 0 && <p className="muted">已合并 {preview.duplicates} 个重复项。</p>}
        </div>
        {unavailable.length > 0 && <div className="script-json__warning">
          <p>{keepUnavailable ? '无法上场' : '将跳过'} {unavailable.length} 个不可用角色（{unavailable.map(id => publicRoleDescription(id)?.name ?? id).join('、')}）</p>
          {!guest && <label><input type="checkbox" checked={keepUnavailable}
            onChange={event => setKeepUnavailable(event.target.checked)} />保留这些角色以便导出，移除后才能开局</label>}
        </div>}
      </>}
    </div>
  </Modal>;
}
