import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AppHeader } from '../../src/app/shell/AppHeader';
import { ClockLobby } from '../../src/features/lobby/ClockLobby';
import type { UserProfile } from '../../src/shared/types';
import '../../src/styles/base.css';
import '../../src/styles/account.css';
import '../../src/styles/fonts.css';
import '../../src/styles/fonts-text-400.css';
import '../../src/styles/fonts-text-500.css';
import '../../src/styles/atmosphere.css';
import '../../src/styles/mobile.css';
import '../../src/styles/layouts/index.css';

// Presentation-only identity: this preview never writes a session or calls auth APIs.
const profile: UserProfile = { id: 'clock-preview', username: 'preview', displayName: '旅人', email: '', createdAt: 0 };
const go = (page: string) => { location.href = `/#${page}`; };
function Preview() {
  return <div className="account-shell">
    <AppHeader profile={profile} onHome={() => location.reload()} onProfile={() => go('profile')} onSettings={() => go('settings')} onLogout={() => go('login')} />
    <ClockLobby profile={profile} activeRoom={null} onResume={() => go('lobby')} onNavigate={go} onEnterSinglePlayer={() => go('simulation-modes')} />
  </div>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><Preview /></StrictMode>);
