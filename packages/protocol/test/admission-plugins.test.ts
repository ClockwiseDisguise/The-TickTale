import { expect, it } from 'vitest';
import {
  adminAdmissionPluginListResponseSchema, adminAdmissionPluginResponseSchema, admissionPluginStatusSchema,
  updateAdmissionPluginRequestSchema,
} from '../src/index.js';

const status = {
  id: 'invitation-code', title: '邀请码', version: '1.0.0', enabled: true, updatedAt: null, updatedBy: null,
  fields: [{ name: 'code', label: '邀请码', required: true, maxLength: 64 }],
};
const open = { ...status, id: 'open', title: '公开注册', fields: [] };

it('accepts enabled-by-default plugins and keeps descriptor fields read-only', () => {
  expect(admissionPluginStatusSchema.parse(status)).toEqual(status);
  expect(admissionPluginStatusSchema.parse({ ...status, linkParam: { param: 'code', field: 'code' } }).linkParam)
    .toEqual({ param: 'code', field: 'code' });
  expect(admissionPluginStatusSchema.parse(open)).toEqual(open);
  expect(admissionPluginStatusSchema.parse({ ...status, enabled: false, updatedAt: 1000, updatedBy: 'account-1' }))
    .toEqual({ ...status, enabled: false, updatedAt: 1000, updatedBy: 'account-1' });
});

it('rejects unknown fields, empty or oversized versions and malformed audit metadata', () => {
  for (const extra of [{ disabledAt: 1000 }, { credentials: { code: 'ABCDEFGHJK' } }, { subjectDigest: 'a'.repeat(64) }]) {
    expect(admissionPluginStatusSchema.safeParse({ ...status, ...extra }).success).toBe(false);
  }
  for (const version of ['', 'v'.repeat(65)]) {
    expect(admissionPluginStatusSchema.safeParse({ ...status, version }).success).toBe(false);
  }
  for (const audit of [{ updatedAt: -1 }, { updatedAt: 1.5 }, { updatedAt: '1000' }, { updatedBy: 'account 1' }, { updatedBy: 1000 }, { enabled: 'true' }]) {
    expect(admissionPluginStatusSchema.safeParse({ ...status, ...audit }).success).toBe(false);
  }
  expect(admissionPluginStatusSchema.safeParse({ ...status, id: 'Invitation-Code' }).success).toBe(false);
  expect(admissionPluginStatusSchema.safeParse({ ...status, fields: [{ name: 'code', label: '邀请码', required: true }] }).success).toBe(false);
});

it('requires version, the enabled flag and both audit columns', () => {
  for (const key of ['version', 'enabled', 'updatedAt', 'updatedBy']) {
    const withoutKey = Object.fromEntries(Object.entries(status).filter(([name]) => name !== key));
    expect(admissionPluginStatusSchema.safeParse(withoutKey).success).toBe(false);
  }
});

it('keeps field hints and input modes for rendering', () => {
  const withPresentation = {
    ...status,
    fields: [
      { name: 'code', label: '邀请码', hint: '请输入 10 位邀请码', required: true, maxLength: 64 },
      { name: 'qq', label: 'QQ 号', required: true, maxLength: 12, inputMode: 'numeric' },
    ],
  };
  expect(admissionPluginStatusSchema.parse(withPresentation)).toEqual(withPresentation);
  expect(adminAdmissionPluginListResponseSchema.parse({ plugins: [withPresentation] })).toEqual({ plugins: [withPresentation] });
});

it('only accepts an explicit boolean toggle on the update request', () => {
  expect(updateAdmissionPluginRequestSchema.parse({ enabled: true })).toEqual({ enabled: true });
  expect(updateAdmissionPluginRequestSchema.parse({ enabled: false })).toEqual({ enabled: false });
  for (const body of [{}, { enabled: 'true' }, { enabled: 1 }, { enabled: null }, { enabled: true, pluginId: 'open' }, { enabled: true, actorId: 'account-9' }]) {
    expect(updateAdmissionPluginRequestSchema.safeParse(body).success).toBe(false);
  }
});

it('projects the whitelist list and the updated plugin without extra fields', () => {
  expect(adminAdmissionPluginListResponseSchema.parse({ plugins: [status, open] })).toEqual({ plugins: [status, open] });
  expect(adminAdmissionPluginListResponseSchema.parse({ plugins: [] })).toEqual({ plugins: [] });
  expect(adminAdmissionPluginResponseSchema.parse({ plugin: { ...open, enabled: false, updatedAt: 1000, updatedBy: 'account-1' } }))
    .toEqual({ plugin: { ...open, enabled: false, updatedAt: 1000, updatedBy: 'account-1' } });
  for (const extra of [{ total: 1 }, { ok: true }]) {
    expect(adminAdmissionPluginListResponseSchema.safeParse({ plugins: [status], ...extra }).success).toBe(false);
    expect(adminAdmissionPluginResponseSchema.safeParse({ plugin: status, ...extra }).success).toBe(false);
  }
  expect(adminAdmissionPluginListResponseSchema.safeParse({ plugins: Array.from({ length: 65 }, () => status) }).success).toBe(false);
  expect(adminAdmissionPluginListResponseSchema.safeParse({ plugins: [status], plugin: status }).success).toBe(false);
  expect(adminAdmissionPluginResponseSchema.safeParse({ plugins: [status] }).success).toBe(false);
  expect(adminAdmissionPluginResponseSchema.safeParse({ plugin: { ...status, enabled: 'false' } }).success).toBe(false);
});
