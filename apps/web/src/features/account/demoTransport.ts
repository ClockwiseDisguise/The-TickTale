import type { RoomEntry, UserProfile } from '../../shared/types';
import { validateEmail, validateUsername, validateDisplayName, validatePassword } from './validation';
import { validateRoomCode, validateRoomKey, validateRoomTitle } from '../lobby/validation';

export const DEMO_ROOM = { id: '731204', key: 'RAVEN26', title: '鸦影镇 · 今夜无眠' };
export const DEMO_PROFILE: UserProfile = { id: 'demo-traveler', username: 'traveler', displayName: '钟楼旅人', email: 'traveler@example.com', createdAt: Date.UTC(2026, 8, 12) };
export const DEMO_STORE_KEY = 'ticktale.demo.v1';
export const SESSION_KEY = 'ticktale.profile.v1';
export const PENDING_KEY = 'ticktale.verification.v1';
export const SESSION_DAYS = 7;

export class FlowError extends Error {
  constructor(public code: string, message: string, public field?: string, public retryAt?: number, public roomId?: string) { super(message); this.name = 'FlowError'; }
}
export async function unsupportedRemote(): Promise<never> {
  throw new FlowError('unavailable', '联网服务尚未接入。邮箱验证、验证码及房间密钥目前仅支持本地演示，请切换到演示模式。');
}
export interface StoragePort { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void }
export interface CaptchaChallenge { id: string; code: string; expiresAt: number }
export interface PendingVerification { email: string; token: string; expiresAt: number; resendAt: number }
export interface LoginInput { identifier: string; password: string; captchaId: string; captcha: string }
export interface RegisterInput { email: string; username: string; displayName: string; password: string; captchaId: string; captcha: string }
interface AccountRecord { profile: UserProfile; salt: string; hash: string; verified: boolean; failures: number; lockedUntil: number }
interface RoomRecord { id: string; title: string; ownerId: string; salt: string; keyHash: string; status: 'lobby' | 'closed' | 'playing'; memberCount: number }
interface VerificationRecord extends PendingVerification { used: boolean }
interface JoinAttempt { count: number; until: number }
interface Snapshot { accounts: AccountRecord[]; rooms: RoomRecord[]; verifications: VerificationRecord[]; memberships: [string, RoomEntry][]; joinAttempts?: [string, JoinAttempt][] }

async function digest(value: string, salt: string): Promise<string> {
  const buffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}:${value}`));
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
export function browserStorage(): StoragePort | undefined { try { return typeof sessionStorage === 'undefined' ? undefined : sessionStorage; } catch { return undefined; } }
export function createDemoTransport({ now = Date.now, storage }: { now?: () => number; storage?: StoragePort } = {}) {
  const accounts = new Map<string, AccountRecord>();
  const rooms = new Map<string, RoomRecord>();
  const verifications = new Map<string, VerificationRecord>();
  const memberships = new Map<string, RoomEntry>();
  const challenges = new Map<string, CaptchaChallenge>();
  const joinAttempts = new Map<string, JoinAttempt>();
  try {
    const raw = storage?.getItem(DEMO_STORE_KEY);
    if (raw) {
      const data = JSON.parse(raw) as Snapshot;
      for (const account of data.accounts ?? []) if (account.profile?.id && account.hash) accounts.set(account.profile.id, account);
      for (const room of data.rooms ?? []) if (/^\d{6}$/.test(room.id) && room.keyHash) rooms.set(room.id, room);
      for (const verification of data.verifications ?? []) if (verification.token) verifications.set(verification.token, verification);
      for (const [id, entry] of data.memberships ?? []) if (entry?.demo) memberships.set(id, entry);
      for (const [id, attempt] of data.joinAttempts ?? []) if (typeof id === 'string' && Number.isInteger(attempt?.count) && attempt.count >= 0 && Number.isFinite(attempt.until)) joinAttempts.set(id, attempt);
    }
  } catch { /* A corrupt local demonstration snapshot starts a fresh demo. */ }
  const persist = () => {
    try { storage?.setItem(DEMO_STORE_KEY, JSON.stringify({ accounts: [...accounts.values()], rooms: [...rooms.values()], verifications: [...verifications.values()], memberships: [...memberships.entries()], joinAttempts: [...joinAttempts.entries()] } satisfies Snapshot)); }
    catch { /* Private mode or storage limits keep this demonstration in memory. */ }
  };
  const ready = (async () => {
    if (!accounts.has(DEMO_PROFILE.id)) accounts.set(DEMO_PROFILE.id, { profile: { ...DEMO_PROFILE }, salt: 'demo-public-account', hash: await digest('Ticktale2026', 'demo-public-account'), verified: true, failures: 0, lockedUntil: 0 });
    if (!rooms.has(DEMO_ROOM.id)) rooms.set(DEMO_ROOM.id, { id: DEMO_ROOM.id, title: DEMO_ROOM.title, ownerId: 'demo-storyteller', salt: 'demo-public-room', keyHash: await digest(DEMO_ROOM.key, 'demo-public-room'), status: 'lobby', memberCount: 7 });
  })();
  const findAccount = (identifier: string) => [...accounts.values()].find(({ profile }) => profile.username.toLowerCase() === identifier.toLowerCase() || profile.email.toLowerCase() === identifier.toLowerCase());
  const checkCaptcha = (id: string, value: string) => {
    const challenge = challenges.get(id);
    challenges.delete(id);
    if (!challenge || challenge.expiresAt <= now()) throw new FlowError('captcha-expired', '验证码已过期，请重新输入', 'captcha');
    if (challenge.code.toLowerCase() !== value.toLowerCase()) throw new FlowError('captcha-invalid', '验证码错误，请重新输入', 'captcha');
  };
  const pendingFor = (email: string): PendingVerification => {
    const pending: VerificationRecord = { email, token: crypto.randomUUID(), expiresAt: now() + 30 * 60_000, resendAt: now() + 60_000, used: false };
    verifications.set(pending.token, pending);
    persist();
    return { ...pending };
  };
  const assertNotInRoom = (profile: UserProfile) => {
    const active = memberships.get(profile.id);
    if (active) throw new FlowError('active-room', '您已有一个进行中的房间，请先退出后再继续', undefined, undefined, active.id);
  };

  return {
    getCaptcha(): CaptchaChallenge {
      const random = crypto.getRandomValues(new Uint8Array(5));
      const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      const challenge = { id: crypto.randomUUID(), code: [...random].map((n) => alphabet[n % alphabet.length]).join(''), expiresAt: now() + 5 * 60_000 };
      challenges.set(challenge.id, challenge);
      return challenge;
    },
    async checkAvailability(kind: 'email' | 'username', value: string): Promise<boolean> {
      await ready;
      return ![...accounts.values()].some(({ profile }) => profile[kind].toLowerCase() === value.toLowerCase());
    },
    async register(input: RegisterInput): Promise<PendingVerification> {
      await ready;
      checkCaptcha(input.captchaId, input.captcha);
      const fields = { email: validateEmail(input.email), username: validateUsername(input.username), displayName: validateDisplayName(input.displayName), password: validatePassword(input.password) };
      for (const [field, error] of Object.entries(fields)) if (error) throw new FlowError(`invalid-${field}`, error, field);
      if (findAccount(input.email)) throw new FlowError('email-taken', '该邮箱已被注册，请直接登录或使用其他邮箱', 'email');
      if (findAccount(input.username)) throw new FlowError('username-taken', '该用户名已被使用，请更换', 'username');
      const salt = crypto.randomUUID();
      const profile: UserProfile = { id: crypto.randomUUID(), username: input.username.toLowerCase(), displayName: input.displayName, email: input.email, createdAt: now() };
      const hash = await digest(input.password, salt);
      if (findAccount(input.email) || findAccount(input.username)) throw new FlowError('username-taken', '邮箱或用户名已被使用，请更换');
      accounts.set(profile.id, { profile, salt, hash, verified: false, failures: 0, lockedUntil: 0 });
      return pendingFor(input.email);
    },
    async login(input: LoginInput): Promise<UserProfile> {
      await ready;
      checkCaptcha(input.captchaId, input.captcha);
      const account = findAccount(input.identifier.trim());
      if (!account) throw new FlowError('invalid-credentials', '账号或密码错误，请重试');
      if (!account.verified) throw new FlowError('email-unverified', '请先完成邮箱验证', 'identifier');
      if (account.lockedUntil > now()) throw new FlowError('account-locked', '登录失败次数过多，账号已锁定，请 15 分钟后重试', undefined, account.lockedUntil);
      if (account.lockedUntil) { account.failures = 0; account.lockedUntil = 0; }
      if (await digest(input.password, account.salt) !== account.hash) {
        account.failures++;
        if (account.failures >= 5) account.lockedUntil = now() + 15 * 60_000;
        persist();
        throw new FlowError(account.lockedUntil ? 'account-locked' : 'invalid-credentials', account.lockedUntil ? '登录失败次数过多，账号已锁定，请 15 分钟后重试' : '账号或密码错误，请重试', undefined, account.lockedUntil || undefined);
      }
      account.failures = 0;
      persist();
      return { ...account.profile };
    },
    async verificationFor(identifier: string): Promise<PendingVerification | undefined> {
      await ready;
      const email = findAccount(identifier)?.profile.email;
      return [...verifications.values()].reverse().find((entry) => entry.email === email && !entry.used);
    },
    async resendVerification(email: string): Promise<PendingVerification> {
      await ready;
      const previous = [...verifications.values()].reverse().find((entry) => entry.email === email);
      if (previous && previous.resendAt > now()) throw new FlowError('rate-limited', '操作过于频繁，请稍后再试', undefined, previous.resendAt);
      if (!findAccount(email)) throw new FlowError('verification-invalid', '验证链接无效，请重新注册一个演示账号');
      for (const item of verifications.values()) if (item.email === email) item.used = true;
      return pendingFor(email);
    },
    async verifyEmail(token: string): Promise<void> {
      await ready;
      const verification = verifications.get(token);
      if (!verification || verification.used) throw new FlowError('verification-invalid', '验证链接无效');
      if (verification.expiresAt <= now()) throw new FlowError('verification-expired', '验证链接已过期');
      const account = findAccount(verification.email);
      if (!account) throw new FlowError('verification-invalid', '验证链接无效');
      account.verified = true;
      verification.used = true;
      persist();
    },
    async updateProfile(profile: UserProfile, patch: { displayName?: string; avatar?: string }): Promise<UserProfile> {
      await ready;
      if (patch.displayName && validateDisplayName(patch.displayName)) throw new FlowError('invalid-display-name', validateDisplayName(patch.displayName)!, 'displayName');
      const next = { ...profile, ...patch };
      const account = accounts.get(profile.id);
      if (account) account.profile = next;
      persist();
      return next;
    },
    async activeRoom(profileId: string): Promise<RoomEntry | undefined> {
      await ready;
      const membership = memberships.get(profileId);
      const room = membership ? rooms.get(membership.id) : undefined;
      if (!room || room.status === 'closed') { if (memberships.delete(profileId)) persist(); return undefined; }
      return membership;
    },
    async createRoom(profile: UserProfile, title: string, key: string): Promise<RoomEntry> {
      await ready;
      assertNotInRoom(profile);
      if (validateRoomTitle(title)) throw new FlowError('invalid-room-title', validateRoomTitle(title)!, 'title');
      if (validateRoomKey(key)) throw new FlowError('invalid-room-key', validateRoomKey(key)!, 'key');
      let id = String(100000 + crypto.getRandomValues(new Uint32Array(1))[0]! % 900000);
      while (rooms.has(id)) id = String(100000 + crypto.getRandomValues(new Uint32Array(1))[0]! % 900000);
      const salt = crypto.randomUUID();
      const keyHash = await digest(key, salt);
      assertNotInRoom(profile);
      rooms.set(id, { id, title, ownerId: profile.id, salt, keyHash, status: 'lobby', memberCount: 1 });
      const entry: RoomEntry = { id, title, viewer: 'storyteller', profile, demo: true, mode: 'created', scenario: 'setup' };
      memberships.set(profile.id, entry);
      persist();
      return entry;
    },
    async joinRoom(profile: UserProfile, code: string, key: string): Promise<RoomEntry> {
      await ready;
      assertNotInRoom(profile);
      if (validateRoomCode(code)) throw new FlowError('invalid-room-code', validateRoomCode(code)!, 'code');
      if (!key) throw new FlowError('invalid-room-key', '请输入房间密钥', 'key');
      const room = rooms.get(code);
      if (!room) throw new FlowError('room-not-found', '房间不存在，请检查房间 ID', 'code');
      if (room.status === 'closed') throw new FlowError('room-closed', '该房间已关闭');
      if (room.status === 'playing') throw new FlowError('room-started', '该房间已开始游戏，无法加入');
      if (room.memberCount >= 16) throw new FlowError('room-full', '该房间已满员，无法加入');
      const attemptId = `${profile.id}:${code}`;
      const attempts = joinAttempts.get(attemptId) ?? { count: 0, until: 0 };
      if (attempts.until > now()) throw new FlowError('join-cooldown', '密钥错误次数过多，请 60 秒后重试', undefined, attempts.until);
      if (attempts.until) { attempts.count = 0; attempts.until = 0; }
      if (await digest(key, room.salt) !== room.keyHash) {
        attempts.count++;
        if (attempts.count >= 5) attempts.until = now() + 60_000;
        joinAttempts.set(attemptId, attempts);
        persist();
        throw new FlowError(attempts.until ? 'join-cooldown' : 'wrong-room-key', attempts.until ? '密钥错误次数过多，请 60 秒后重试' : '房间密钥错误，请重新输入', 'key', attempts.until || undefined);
      }
      assertNotInRoom(profile);
      if (room.memberCount >= 16) throw new FlowError('room-full', '该房间已满员，无法加入');
      room.memberCount++;
      joinAttempts.delete(attemptId);
      const entry: RoomEntry = { id: code, title: room.title, viewer: 'player', profile, demo: true, mode: 'joined', scenario: 'setup' };
      memberships.set(profile.id, entry);
      persist();
      return entry;
    },
    async abandonRoom(profileId: string): Promise<void> {
      await ready;
      const active = memberships.get(profileId);
      const room = active ? rooms.get(active.id) : undefined;
      if (room?.ownerId === profileId) {
        room.status = 'closed'; room.memberCount = 0;
        for (const [memberId, membership] of memberships) if (membership.id === room.id) memberships.delete(memberId);
      } else if (room) room.memberCount = Math.max(0, room.memberCount - 1);
      memberships.delete(profileId);
      persist();
    },
  };
}

export type DemoTransport = ReturnType<typeof createDemoTransport>;
