import { useEffect } from 'react';
import type { AccountAiTrialViewDto, AiSettingsResponseDto } from '@ticktale/protocol';
import { getAiSettings } from './remoteTransport';

export function useAiTrialRefresh(trial: AccountAiTrialViewDto | null | undefined, update: (settings: AiSettingsResponseDto) => void) {
  useEffect(() => {
    if (!trial?.enabled) return;
    const { nextResetAt } = trial;
    let active = true;
    let retryDelay = 60_000;
    async function refresh() {
      try {
        const settings = await getAiSettings();
        if (!active) return;
        if (!settings.trial || settings.trial.nextResetAt > nextResetAt) {
          update(settings);
          return;
        }
      } catch {
        // 网络中断或本机时钟快于服务器时，保留当前额度并逐步延长重试间隔。
      }
      if (!active) return;
      timer = window.setTimeout(refresh, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 3_600_000);
    }
    const delay = nextResetAt - Date.now();
    let timer = window.setTimeout(refresh, delay > 0 ? Math.min(delay, 86_400_000) : retryDelay);
    return () => { active = false; window.clearTimeout(timer); };
  }, [trial, update]);
}
