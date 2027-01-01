import { useCopy } from '../../shared/i18n';
import { FileDown } from 'lucide-react';
import { notify } from '../../shared/ui/useToast';
import { exportScriptJson, type ScriptRoster } from './scriptJson';

export function ScriptJsonExport({ script, disabled, label }: {
  script: ScriptRoster; disabled?: boolean; label?: string;
}) {
  const { t } = useCopy();
  function download() {
    try {
      const { filename, json } = exportScriptJson(script);
      const link = document.createElement('a');
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      link.href = url;
      link.download = filename;
      link.click();
    } catch { notify('下载失败，请重试。', 'error'); }
  }
  return <button type="button" className="button button--ghost button--small" aria-label={label}
    title="导出集石格式的角色列表，剧本名作为文件名，人数范围不写入文件"
    disabled={disabled || !script.roles.length} onClick={download}>
    <FileDown size={16} />{t('导出 JSON')}
  </button>;
}
