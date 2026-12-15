import { CompactGroup } from '../../shared/ui/CompactControls';
import { LayoutDashboard } from 'lucide-react';
import { setLobbyView, useLobbyView, type LobbyView } from '../lobby/lobbyView';

const LOBBY_VIEW_OPTIONS: ReadonlyArray<{ value: LobbyView; label: string }> = [
  { value: '2d', label: '经典大厅' },
  { value: '3d', label: '星空大厅' },
];
const LOBBY_VIEW_DESCRIPTION: Record<LobbyView, string> = {
  '2d': '钟盘卡片式大厅，转动钟盘浏览各个入口。',
  '3d': '环绕星环的 3D 大厅，悬停点亮入口并展开详情面板。',
};

export function LobbyViewSettings() {
  const view = useLobbyView();
  return <CompactGroup title={<><LayoutDashboard size={16} />默认大厅</>} summary={LOBBY_VIEW_OPTIONS.find(option => option.value === view)?.label}>
  <section className="settings-section lobby-view-settings" aria-labelledby="settings-lobby-view-title">
    <div className="settings-inline-row">
      <div className="settings-inline-row__copy">
        <div className="settings-section__heading"><h3 id="settings-lobby-view-title"><LayoutDashboard size={16} />默认大厅界面</h3></div>
        <p className="settings-section__note">{LOBBY_VIEW_DESCRIPTION[view]}</p>
        <p className="lobby-view-settings__note">偏好仅保存在当前浏览器。星空大厅需要 WebGL，不支持的设备会自动回退为列表视图。</p>
      </div>
      <div className="profile-visibility-options" role="radiogroup" aria-label="默认大厅界面">
        {LOBBY_VIEW_OPTIONS.map(option => <button key={option.value} type="button" role="radio"
          aria-checked={view === option.value} onClick={() => setLobbyView(option.value)}>
          {option.label}
        </button>)}
      </div>
    </div>
  </section></CompactGroup>;
}
