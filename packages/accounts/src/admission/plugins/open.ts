import type { AdmissionGrant, AdmissionPlugin, AdmissionOutcome } from '../ports.js';

/** 每次 admit 都返回独立 grant：grant 日后带上状态时，模块级单例会跨请求互相污染。 */
function createEmptyGrant(): AdmissionGrant {
  return {
    async bind() {},
    async confirm() {},
    async release() {},
  };
}

/** 公开注册：无凭据直接通过；保护只剩图形验证码与注册限流。 */
export function createOpenAdmissionPlugin(): AdmissionPlugin {
  return {
    descriptor: {
      id: 'open',
      version: '1.0.0',
      title: '公开注册',
      fields: [],
    },
    async admit(): Promise<AdmissionOutcome> {
      return { status: 'admitted', grant: createEmptyGrant() };
    },
  };
}
