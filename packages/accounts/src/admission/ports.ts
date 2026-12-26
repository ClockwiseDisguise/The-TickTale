import type { AccountId } from '@ticktale/core';

/** 前端据此渲染输入框；服务端仍由插件自身裁定语义。 */
export interface AdmissionField {
  readonly name: string;
  readonly label: string;
  readonly hint?: string;
  readonly required: boolean;
  readonly maxLength: number;
  readonly inputMode?: 'text' | 'numeric';
}

export interface AdmissionPluginDescriptor {
  /** 稳定标识，^[a-z0-9][a-z0-9-]{1,63}$ */
  readonly id: string;
  /** 插件实现版本；仅审计元数据，不参与 subject 唯一键。身份语义变化应发布新插件 id。 */
  readonly version: string;
  readonly title: string;
  /** 空数组表示无需凭据。 */
  readonly fields: readonly AdmissionField[];
  /** 邀请链接参数：#register?code=xxx 预填到指定字段。 */
  readonly linkParam?: { readonly param: string; readonly field: string };
}

export interface AdmissionRequest {
  readonly pluginId: string;
  readonly credentials: Readonly<Record<string, string>>;
}

export interface AdmissionContext {
  readonly now: () => number;
}

/** 插件可返回的对外稳定拒绝码；accounts 原样映射为 AccountError。 */
export type AdmissionRejectionCode =
  | 'invitation-invalid'      // 邀请码无效、已过期或已用完
  | 'admission-invalid'       // 凭据无效、不存在或已过期
  | 'admission-incomplete'    // 凭据不足以证明完整身份
  | 'admission-mismatch'      // 凭据与填写信息不一致
  | 'admission-already-used'  // subject 已被占用、占位窗口已过或已绑到别的账号
  | 'admission-rate-limited'  // 入站准入限流、出站节流或上游限流
  | 'admission-unavailable';  // 依赖不可用、超时或响应无法解析

export interface AdmissionGrant {
  /** 仅由认证插件签发。同库主体与账号一起提交，无需另行确认。 */
  readonly subjectId?: string;
  /** 账号写入前调用；写入失败调用 release()。两者都必须幂等。 */
  bind(accountId: AccountId): Promise<void>;
  /**
   * 账号写入成功后调用，把占位窗口转成长期占用；重复调用幂等成功。
   * 行已不存在、仍是 pending 或已被过期接管时必须抛错：账号此刻已写入，
   * 上层只靠这个抛错记 error 日志告警，静默成功会让重复注册无迹可寻。
   */
  confirm(): Promise<void>;
  release(): Promise<void>;
}

export type AdmissionOutcome =
  | { readonly status: 'admitted'; readonly grant: AdmissionGrant }
  | { readonly status: 'rejected'; readonly code: AdmissionRejectionCode };

export interface AdmissionPlugin {
  readonly descriptor: AdmissionPluginDescriptor;
  admit(request: AdmissionRequest, context: AdmissionContext): Promise<AdmissionOutcome>;
}

export interface RegistrationSubjectRepository {
  /**
   * 占用一个 subject。唯一冲突且既有行未过期时抛 AccountError('admission-already-used')；
   * 占位窗口已过的行被接管（改写为新 id、state='pending'、清空 account_id 并刷新过期时间）。
   * `pluginVersion` 只写入审计列，不参与唯一键；`digest` 由 `SubjectDigest.compute` 生成（不含版本）。
   */
  claim(
    pluginId: string,
    pluginVersion: string,
    digest: string,
    now: number,
    ttlMs: number,
  ): Promise<{ readonly id: string }>;
  /**
   * 把占位绑定到账号。`now` 必须由调用方传入（与 claim 同一时钟），不能用数据库时间。
   * 仅 `state='pending'` 且 `expires_at > now` 时绑定；`state='bound'` 且 `account_id` 等于本次
   * `accountId` 时幂等成功（不受窗口是否过期影响，否则重试会炸）。其余情况——行不存在、
   * pending 但窗口已过期、已绑到别的账号、`account_id` 已被另一 subject 占用——一律抛
   * AccountError('admission-already-used')。
   */
  bind(id: string, accountId: AccountId, now: number): Promise<void>;
  /**
   * 清空 bound 行的占位窗口（expires_at 置 NULL），表示长期占用；已确认的行重复 confirm 幂等成功。
   * 行不存在、仍是 pending 或已被过期接管时必须抛 AccountError('admission-already-used')：
   * 账号此时已写入，上层靠这个抛错记 error 日志告警。
   */
  confirm(id: string): Promise<void>;
  /** 删除本 grant 尚未确认的占位行；幂等，已确认行与已被接管的行静默忽略。 */
  release(id: string): Promise<void>;
}

export interface SubjectDigest {
  /** 稳定摘要：HMAC-SHA256(key, pluginId + '\0' + subject)，不含插件版本。 */
  compute(pluginId: string, subject: string): string;
}

export interface AdmissionPluginState {
  readonly pluginId: string;
  readonly disabledAt: number | null;
  readonly updatedAt: number;
  readonly updatedBy: AccountId | null;
}

export interface AdmissionPluginStateRepository {
  list(): Promise<readonly AdmissionPluginState[]>;
  /** 按 plugin_id upsert；enabled = true 时写 disabled_at = NULL。 */
  set(pluginId: string, enabled: boolean, updatedBy: AccountId, now: number): Promise<AdmissionPluginState>;
}
