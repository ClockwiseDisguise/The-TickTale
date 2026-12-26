import type { AiTrialUnavailableReason } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import type { LlmModelCredential, ModelRequestObserver } from '@ticktale/llm';
import type { AccountServices } from '../../accounts/services.js';

export function formatTrialBlockedMessage(reason: AiTrialUnavailableReason): string {
  switch (reason) {
    case 'account-exhausted':
      return '当前账号的今日免费体验额度已用完，每天北京时间 04:00 自动刷新。你也可以前往「设置 → AI 配置」切换为自己的模型。';
    case 'site-daily-exhausted':
      return '全站今日免费体验额度已达上限，每天北京时间 04:00 自动刷新。你也可以前往「设置 → AI 配置」切换为自己的模型。';
    case 'account-disabled':
      return '当前账号暂不可使用平台免费体验，请前往「设置 → AI 配置」切换为自己的模型配置。';
    case 'seat-limit':
      return '当前房间 AI 席位数超过平台免费体验限制，请减少 AI 席位或切换为自己的模型配置。';
    default:
      return '平台免费体验通道当前不可用，请前往「设置 → AI 配置」配置自己的模型。';
  }
}

/**
 * Resolves credentials strictly according to the room owner's selected source
 * ('trial' vs 'personal') without silently crossing over to personal paid keys.
 */
export function createOwnerAiCredentials(options: {
  readonly services: Pick<AccountServices, 'aiSettings' | 'aiTrial'>;
  readonly ownerId: AccountId;
  readonly aiSeatCount?: number;
  readonly onTrialBlocked?: (reason: AiTrialUnavailableReason, message: string) => void;
}) {
  let activeSource: 'trial' | 'personal' = 'personal';
  let activePeriodKey: string | undefined;
  const reportedReasons = new Set<AiTrialUnavailableReason>();

  async function loadCredentials(): Promise<readonly LlmModelCredential[]> {
    let personal: readonly LlmModelCredential[] = [];
    try {
      personal = await options.services.aiSettings.credentials(options.ownerId);
    } catch {
      personal = [];
    }
    const resolved = await options.services.aiTrial.resolveTrialCredentialForAccount(options.ownerId, {
      ...(options.aiSeatCount !== undefined ? { aiSeatCount: options.aiSeatCount } : {}),
      hasPersonalCredentials: personal.length > 0,
    });
    activeSource = resolved.source;
    activePeriodKey = resolved.periodKey;
    if (resolved.source === 'personal') {
      return personal;
    }
    if (resolved.blockedReason) {
      if (!reportedReasons.has(resolved.blockedReason)) {
        reportedReasons.add(resolved.blockedReason);
        options.onTrialBlocked?.(resolved.blockedReason, formatTrialBlockedMessage(resolved.blockedReason));
      }
      return [];
    }
    return resolved.credentials;
  }

  function wrapOnRequest(observer?: ModelRequestObserver): ModelRequestObserver | undefined {
    return (info, origin) => {
      const usingTrial = activeSource === 'trial';
      const periodKey = activePeriodKey;
      if (usingTrial) {
        void options.services.aiTrial.recordTrialRequest(options.ownerId, periodKey).catch(() => {});
      }
      const innerFinish = observer?.(info, origin);
      return receipt => {
        if (usingTrial && receipt.usage) {
          void options.services.aiTrial.recordTrialTokens(options.ownerId, {
            inputTokens: receipt.usage.inputTokens,
            cachedTokens: receipt.usage.cachedInputTokens ?? 0,
            outputTokens: receipt.usage.outputTokens,
          }, periodKey).catch(() => {});
        }
        innerFinish?.(receipt);
      };
    };
  }

  return { loadCredentials, wrapOnRequest };
}
