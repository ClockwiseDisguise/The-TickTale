import { AccountError } from '../../errors.js';
import type { InvitationCodeService } from '../../invitations/invitation-code-service.js';
import type { AdmissionPlugin, AdmissionOutcome } from '../ports.js';

/** 邀请码准入：消耗与回滚都收进这里，register 不再知道邀请码。 */
export function createInvitationCodeAdmissionPlugin(deps: {
  readonly invitationCodes: InvitationCodeService;
}): AdmissionPlugin {
  return {
    descriptor: {
      id: 'invitation-code',
      version: '1.0.0',
      title: '邀请码',
      fields: [{ name: 'code', label: '邀请码', hint: '本站仅限管理员邀请注册', required: true, maxLength: 64 }],
      linkParam: { param: 'code', field: 'code' },
    },
    async admit(request): Promise<AdmissionOutcome> {
      const code = request.credentials.code ?? '';
      try {
        await deps.invitationCodes.consume(code);
      } catch (error) {
        if (error instanceof AccountError && error.code === 'invitation-invalid') {
          return { status: 'rejected', code: 'invitation-invalid' };
        }
        throw error;
      }
      return {
        status: 'admitted',
        grant: {
          async bind() {},
          async confirm() {},
          async release() {
            await deps.invitationCodes.release(code);
          },
        },
      };
    },
  };
}
