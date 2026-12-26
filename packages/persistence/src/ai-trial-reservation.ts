import {
  trialPeriodKey, type AccountAiTrialRecord, type AiTrialConfigRecord, type TrialReservationInput, type TrialTokenUsage,
} from '@ticktale/accounts';

export function trialChannelMatches(input: TrialReservationInput, config: AiTrialConfigRecord,
  preset: { revision: number; disabledAt: number | null } | undefined, status: string | undefined): boolean {
  return status === 'active' && config.enabled && !!config.encryptedKey && !!config.model.trim()
    && config.configVersion === input.configVersion && config.presetId === input.presetId
    && config.presetRevision === input.presetRevision && preset?.disabledAt === null
    && preset.revision === input.presetRevision && (config.maxAiSeats === 0 || input.aiSeatCount <= config.maxAiSeats);
}

/** 仅在账号和全站用量都锁定后调用，返回可继续累加的本周期计数。 */
export function reservableUsage(input: TrialReservationInput, config: AiTrialConfigRecord,
  account: AccountAiTrialRecord, dailyUsed: number, at: number): number | undefined {
  if (account.disabled || account.mode === 'personal' || (account.mode === 'auto' && input.hasPersonalCredentials)
    || trialPeriodKey(at) !== input.periodKey || (account.periodKey !== null && account.periodKey > input.periodKey)
    || dailyUsed >= config.dailySiteLimit) return undefined;
  const used = account.periodKey === input.periodKey ? account.usedRequests : 0;
  return used < config.defaultAccountQuota + account.bonusRequests ? used : undefined;
}

export function cleanTrialTokens(tokens: TrialTokenUsage): TrialTokenUsage {
  const clean = (n: number) => Number.isSafeInteger(n) && n >= 0 ? n : 0;
  return { inputTokens: clean(tokens.inputTokens), cachedTokens: clean(tokens.cachedTokens), outputTokens: clean(tokens.outputTokens) };
}
