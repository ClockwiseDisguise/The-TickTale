import type { AiSettingsTestResponse } from '@ticktale/protocol';

type Scope = 'account' | 'trial';

function failureMessage({ reason, status }: Extract<AiSettingsTestResponse, { ok: false }>, scope: Scope) {
  if (reason === 'timeout') return '连接超时，请检查服务地址或稍后重试。';
  if (reason === 'network') return '无法连接到模型服务，请检查地址与网络。';
  if (reason === 'invalid-response') return '模型服务已响应，但返回内容不符合预期。';
  if (reason === 'invalid-request') return scope === 'account'
    ? '配置不完整，请检查模型名与 API Key。'
    : '配置不完整，请检查服务预设、模型 ID 与 API Key。';
  if (status === 401 || status === 403) return 'API Key 无效或无权访问该模型。';
  if (status === 402) return scope === 'account'
    ? '模型账户余额不足或额度已用完（HTTP 402），请先充值或更换 API Key。'
    : '模型账户余额不足或额度已用完（HTTP 402）。';
  if (status === 404) return scope === 'account'
    ? '请求地址或模型不存在（HTTP 404），请检查服务预设与模型 ID。'
    : '请求地址或模型不存在（HTTP 404）。';
  if (status === 429) return '模型服务限流，请稍后重试。';
  return `模型服务返回 HTTP ${status ?? '错误'}。`;
}

export function aiConnectionResult(response: AiSettingsTestResponse, scope: Scope) {
  return {
    ok: response.ok,
    message: response.ok ? `连接成功，耗时 ${response.latencyMs} ms。` : failureMessage(response, scope),
  };
}
