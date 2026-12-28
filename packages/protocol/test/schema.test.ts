import { describe, expect, it } from 'vitest';
import * as protocol from '../src/index.js';

const VERSION = protocol.PROTOCOL_VERSION;

const profile = {
  id: 'account-1', username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝',
  avatar: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null, createdAt: 1000, recordsVisibility: 'public', role: 'user', tutorialSeen: false,
};
const room = {
  id: '123456', title: '今晚的钟楼', status: 'lobby', hostId: 'account-1', storyteller: { kind: 'human', accountId: 'account-1' },
  seatCount: 2, memberLimit: 4, spectatorVisibility: 'public', version: 0, createdAt: 1000, updatedAt: 1000,
  members: [
    { accountId: 'account-1', displayName: '爱丽丝', seat: null, joinedAt: 1000 },
    { accountId: 'account-2', displayName: '鲍勃', seat: 1, joinedAt: 1000 },
  ],
};
const playingRoom = { ...room, status: 'playing' };

function gameRequest(command: unknown) { return { kind: 'request', version: VERSION, requestId: 'req-1', type: 'game.command', payload: { roomId: '123456', command } }; }
describe('account contracts', () => {
  it('accepts bounded raw input while leaving business normalization to accounts', () => {
    const captcha = { captchaId: 'captcha-1', captcha: 'aB23c' };
    const admission = { pluginId: 'invitation-code', credentials: { code: 'ABCDEFGHJK' } };
    const input = {
      username: ' Alice ', email: ' Alice@Gmail.com ', displayName: ' 爱丽丝 ', password: '  a long passphrase  ', admission, ...captcha,
    };
    expect(protocol.registerRequestSchema.parse(input)).toEqual(input);
    expect(protocol.loginRequestSchema.parse({ username: 'alice', password: 'legacy', ...captcha }))
      .toEqual({ username: 'alice', password: 'legacy', ...captcha });
    expect(protocol.updateDisplayNameRequestSchema.parse({ displayName: '新昵称' })).toEqual({ displayName: '新昵称' });
    const avatar = 'data:image/webp;base64,UklGRiQAAABXRUJQ';
    expect(protocol.updateAvatarRequestSchema.parse({ avatar })).toEqual({ avatar });
    const avatarUrl = '/api/avatars/account-1/0123456789abcdef.webp';
    expect(protocol.accountProfileSchema.parse({ ...profile, avatar: avatarUrl })).toEqual({ ...profile, avatar: avatarUrl });
    const challenge = { id: 'captcha-1', image: 'data:image/svg+xml;base64,PHN2Zy8+', expiresAt: 6000 };
    expect(protocol.captchaChallengeSchema.parse(challenge)).toEqual(challenge);
    const descriptor = {
      id: 'invitation-code', title: '邀请码',
      fields: [{ name: 'code', label: '邀请码', required: true, maxLength: 64 }],
      linkParam: { param: 'code', field: 'code' },
    };
    expect(protocol.publicConfigSchema.parse({ admissionPlugins: [descriptor] }))
      .toEqual({ admissionPlugins: [descriptor] });
    expect(protocol.publicConfigSchema.safeParse({}).success).toBe(false);
  });

  it('rejects forged identity fields and unbounded credentials', () => {
    const captcha = { captchaId: 'captcha-1', captcha: 'aB23c' };
    const admission = { pluginId: 'open', credentials: {} };
    const registration = { username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝', password: 'password', admission, ...captcha };
    expect(protocol.registerRequestSchema.safeParse({ ...registration, id: 'admin' }).success).toBe(false);
    expect(protocol.registerRequestSchema.safeParse({ ...registration, invitationCode: 'ABCDEFGHJK' }).success).toBe(false);
    expect(protocol.registerRequestSchema.safeParse({ ...registration, admission: undefined }).success).toBe(false);
    expect(protocol.registerRequestSchema.safeParse({ ...registration, admission: { ...admission, pluginId: 'Open' } }).success).toBe(false);
    expect(protocol.registerRequestSchema.safeParse({ ...registration, admission: { ...admission, extra: true } }).success).toBe(false);
    expect(protocol.registerRequestSchema.safeParse({ ...registration, admission: { pluginId: 'open', credentials: { code: 'x'.repeat(257) } } }).success).toBe(false);
    expect(protocol.registerRequestSchema.safeParse({
      username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝', password: 'password',
    }).success).toBe(false);
    expect(protocol.loginRequestSchema.safeParse({ username: 'alice', password: 'a'.repeat(257), ...captcha }).success).toBe(false);
    expect(protocol.loginRequestSchema.safeParse({ username: 'alice', password: 'legacy' }).success).toBe(false);
    expect(protocol.loginRequestSchema.safeParse({
      username: 'alice', password: 'legacy', captchaId: 'captcha-1', captcha: 'a'.repeat(17),
    }).success).toBe(false);
    expect(protocol.captchaChallengeSchema.safeParse({
      id: 'captcha-1', image: 'data:image/png;base64,AAAA', expiresAt: 6000,
    }).success).toBe(false);
    expect(protocol.updateDisplayNameRequestSchema.safeParse({ id: 'victim', displayName: '改名' }).success).toBe(false);
    expect(protocol.updateAvatarRequestSchema.safeParse({ avatar: 'data:image/svg+xml;base64,AAAA' }).success).toBe(false);
    expect(protocol.updateAvatarRequestSchema.safeParse({ avatar: 'data:image/png;base64,AAAA', id: 'victim' }).success).toBe(false);
    expect(protocol.updateAvatarRequestSchema.safeParse({
      avatar: `data:image/png;base64,${'A'.repeat(protocol.AVATAR_DATA_URL_MAX_LENGTH)}`,
    }).success).toBe(false);
  });

  it('only accepts public profile fields and excludes bearer tokens from JSON login responses', () => {
    expect(protocol.accountProfileSchema.parse(profile)).toEqual(profile);
    const login = { profile, expiresAt: 6000 };
    expect(protocol.loginResponseSchema.parse(login)).toEqual(login);
    for (const extra of [{ passwordHash: 'secret' }, { password: 'secret' }, { status: 'disabled' }]) {
      expect(protocol.accountProfileSchema.safeParse({ ...profile, ...extra }).success).toBe(false);
    }
    expect(protocol.accountProfileSchema.safeParse({ ...profile, avatar: 'data:image/png;base64,AAAA' }).success).toBe(false);
    expect(protocol.loginResponseSchema.safeParse({ ...login, token: 'secret' }).success).toBe(false);
    const { role: _role, ...withoutRole } = profile;
    expect(protocol.accountProfileSchema.safeParse(withoutRole).success).toBe(false);
    expect(protocol.accountProfileSchema.safeParse({ ...profile, role: 'owner' }).success).toBe(false);
  });

  it('projects other players without email or privacy settings and keeps records visibility explicit', () => {
    const publicProfile = { id: 'account-1', username: 'alice', displayName: '爱丽丝', avatar: null, avatarFrameId: null, bubbleThemeId: null, createdAt: 1000 };
    const visible = { visible: true as const, profile: publicProfile, recordsHidden: false };
    expect(protocol.publicAccountProfileSchema.parse(publicProfile)).toEqual(publicProfile);
    expect(protocol.publicAccountProfileResponseSchema.parse(visible)).toEqual(visible);
    expect(protocol.publicAccountProfileResponseSchema.parse({ visible: false })).toEqual({ visible: false });
    expect(protocol.publicAccountProfileResponseSchema.safeParse({ visible: true, profile: publicProfile }).success).toBe(false);
    expect(protocol.publicAccountProfileSchema.safeParse({ ...publicProfile, email: 'alice@gmail.com' }).success).toBe(false);
    expect(protocol.publicAccountProfileSchema.safeParse({ ...publicProfile, recordsVisibility: 'private' }).success).toBe(false);
    expect(protocol.publicAccountProfileSchema.safeParse({ ...publicProfile, role: 'admin' }).success).toBe(false);
    for (const recordsVisibility of ['public', 'friends', 'private'] as const) {
      expect(protocol.updateRecordsVisibilityRequestSchema.parse({ recordsVisibility })).toEqual({ recordsVisibility });
    }
    expect(protocol.updateRecordsVisibilityRequestSchema.safeParse({ recordsVisibility: 'everyone' }).success).toBe(false);
    expect(protocol.updateRecordsVisibilityRequestSchema.safeParse({ recordsVisibility: 'private', targetId: 'victim' }).success).toBe(false);
  });
});

describe('lobby contracts', () => {
  it('validates stable seat identities while accepting legacy snapshots', () => {
    expect(protocol.roomViewSchema.safeParse(room).success).toBe(true);
    expect(protocol.roomViewSchema.parse({ ...room, seatIds: ['seat-1', 'seat-2'] }).seatIds).toEqual(['seat-1', 'seat-2']);
    for (const seatIds of [[], ['seat-1'], ['seat-1', 'seat-1'], ['seat-1', 'seat-2', 'seat-3']]) {
      expect(protocol.roomViewSchema.safeParse({ ...room, seatIds }).success).toBe(false);
    }
  });

  it('accepts public room snapshots without hidden state, including game statuses', () => {
    expect(protocol.roomViewSchema.parse(room)).toEqual(room);
    expect(protocol.roomViewSchema.parse(playingRoom)).toEqual(playingRoom);
    expect(protocol.roomViewSchema.parse({ ...room, status: 'finished' })).toMatchObject({ status: 'finished' });
    expect(protocol.roomViewSchema.parse({ ...room, status: 'closed', members: [] })).toMatchObject({ status: 'closed' });
    expect(protocol.roomViewSchema.safeParse({ ...room, status: 'paused' }).success).toBe(false);
    expect(protocol.roomViewSchema.safeParse({ ...room, id: 'room-1' }).success).toBe(false);
    expect(protocol.roomViewSchema.safeParse({ ...room, keyHash: 'secret' }).success).toBe(false);
    expect(protocol.roomViewSchema.safeParse({ ...room, bannedAccountIds: ['account-3'] }).success).toBe(false);
    expect(protocol.roomViewSchema.safeParse({ ...room, members: [{ ...room.members[0], role: 'demon' }] }).success).toBe(false);
    const avatar = '/api/avatars/account-1/0123456789abcdef.webp';
    expect(protocol.roomViewSchema.parse({ ...room, members: [{ ...room.members[0], avatar }, room.members[1]] }))
      .toMatchObject({ members: [{ accountId: 'account-1', avatar }, room.members[1]] });
    expect(protocol.roomViewSchema.safeParse({ ...room, members: [{ ...room.members[0], avatar: 'data:image/png;base64,AAAA' }] }).success).toBe(false);
    expect(protocol.roomViewSchema.safeParse({ ...room, members: [{ ...room.members[0], avatar: '/api/avatars/account-1/not-a-hash.webp' }] }).success).toBe(false);
    // 头像 URL 复用 identifier 的长度与字符集，超长 id 同样不合法。
    expect(protocol.roomViewSchema.safeParse({
      ...room, members: [{ ...room.members[0], avatar: `/api/avatars/${'a'.repeat(129)}/0123456789abcdef.webp` }],
    }).success).toBe(false);
  });

  it.each([
    { members: [room.members[0], room.members[0]] },
    { members: [room.members[0], room.members[1], { accountId: 'account-3', displayName: '查理', seat: 1, joinedAt: 1000 }] },
    { storyteller: { kind: 'human', accountId: 'missing' } },
    { storyteller: { kind: 'human', accountId: 'account-2' } },
    { members: [room.members[0], { ...room.members[1], seat: 3 }] },
    { updatedAt: 999 },
    { memberLimit: 1 },
  ])('rejects an inconsistent room snapshot: %j', (change) => {
    expect(protocol.roomViewSchema.safeParse({ ...room, ...change }).success).toBe(false);
    expect(protocol.roomViewSchema.safeParse({ ...playingRoom, ...change }).success).toBe(false);
  });

  it('accepts each bounded room request and disallows a client-supplied actor', () => {
    const requests = [
      ['room.create', { title: '房间' }],
      ['room.create', { title: '今晚的钟楼', roomKey: 'Night-26' }],
      ['room.create', { title: '铃'.repeat(64), roomKey: 'Night-26' }],
      ['room.list', { offset: 0, limit: 20 }],
      ['room.mine', {}],
      ['room.join', { roomId: '123456', roomKey: 'Night-26' }],
      ['room.join', { roomId: '123456', inviteToken: 'a'.repeat(43) }],
      ['room.join', { roomId: '123456' }],
      ...['get', 'leave', 'stand', 'close'].map((action) => [`room.${action}`, { roomId: '123456' }]),
      ['room.sit', { roomId: '123456', seat: 1 }],
      ['room.assignSeat', { roomId: '123456', targetId: 'account-2', seat: 1 }],
      ...['removeFromSeat', 'transferHost', 'transferStoryteller', 'kick', 'ban', 'unban'].map((action) => [
        `room.${action}`, { roomId: '123456', targetId: 'account-2' },
      ]),
      ['room.setVisibility', { roomId: '123456', visibility: 'storyteller' }],
      ['room.rename', { roomId: '123456', title: '新的钟楼' }],
      ['room.rename', { roomId: '123456', title: '铃'.repeat(64) }],
      ['room.setKey', { roomId: '123456', roomKey: 'Next-27' }],
      ['room.setKey', { roomId: '123456', roomKey: null }],
      ['room.setKey', { roomId: '123456', roomKey: 'K'.repeat(16) }],
    ];
    for (const [type, payload] of requests) {
      const request = { kind: 'request', version: VERSION, requestId: 'req-1', type, payload };
      expect(protocol.clientMessageSchema.safeParse(request).success, String(type)).toBe(true);
      expect(protocol.clientMessageSchema.safeParse({ ...request, actorId: 'admin' }).success).toBe(false);
    }
  });

  it.each([
    ['room.sit', { roomId: '123456', seat: 0 }],
    ['room.sit', { roomId: '123456', seat: 1.5 }],
    ['room.create', { title: '', seatCount: 21, roomKey: 'Night-26' }],
    ['room.create', { title: '房间', roomKey: '' }],
    ['room.join', { roomId: '123456', bypass: true }],
    ['room.join', { roomId: '123456', inviteToken: 'short' }],
    ['room.create', { title: '房间', roomKey: 'abc' }],
    ['room.create', { title: '房间', roomKey: '密码1234' }],
    ['room.create', { title: '房间', roomKey: 'key with space' }],
    ['room.create', { title: '铃'.repeat(65), roomKey: 'Night-26' }],
    ['room.create', { title: '房间\n', roomKey: 'Night-26' }],
    ['room.rename', { roomId: '123456', title: '' }],
    ['room.rename', { roomId: '123456', title: '铃'.repeat(65) }],
    ['room.rename', { roomId: '123456' }],
    ['room.setKey', { roomId: '123456' }],
    ['room.setKey', { roomId: '123456', roomKey: 'abc' }],
    ['room.setKey', { roomId: '123456', roomKey: 'K'.repeat(17) }],
    ['room.setKey', { roomId: '123456', roomKey: 'key with space' }],
    ['room.setKey', { roomId: '123456', roomKey: '密码1234' }],
    ['room.setKey', { roomId: '12345', roomKey: 'Next-27' }],
    ['room.setKey', { roomId: '123456', roomKey: 'Next-27', extra: true }],
    ['room.list', { offset: -1, limit: 1000 }],
    ['room.join', { roomId: '123456', accountId: 'victim', roomKey: 'Night-26' }],
    ['room.join', { roomId: '123456', roomKey: '' }],
    ['room.join', { roomId: '12345', roomKey: 'Night-26' }],
    ['room.join', { roomId: '123456', roomKey: 'Night-26-Ticktale' }],
  ])('rejects invalid request payloads: %s', (type, payload) => {
    expect(protocol.clientMessageSchema.safeParse({ kind: 'request', version: VERSION, requestId: 'req-1', type, payload }).success).toBe(false);
  });
});

describe('game command contracts', () => {
  const commands = [
    { type: 'enterDay' },
    { type: 'endDay' },
    { type: 'enterNight' },
    { type: 'endNominations' },
    { type: 'nominate', nominee: 2 },
    { type: 'nominate', nominee: 0 },
    { type: 'publicClaim', claim: { type: 'statement', text: '我是洗衣妇' } },
    { type: 'publicClaim', intentId: 'statement-1', claim: { type: 'statement', text: '我是洗衣妇' } },
    { type: 'reviewDeclaration', id: 'statement-1', actor: 1, day: 1, allow: true },
    { type: 'reviewDeclaration', id: 'statement-1', actor: 1, day: 1, allow: false },
    { type: 'publicClaim', claim: { type: 'roleGuess', guesses: [{ target: 2, role: 'imp' }] } },
    { type: 'publicClaim', claim: { type: 'custom', tag: 'goblin' } },
    { type: 'publicClaim', claim: { type: 'custom', tag: 'goblin', text: '今天被处决我获胜' } },
    { type: 'storytellerKill', target: 2 },
    { type: 'forceEnd', winner: 'good', reason: '反方放弃' },
  ];

  it('round-trips bounded commands and derives the actor from the session', () => {
    for (const command of commands) {
      const request = gameRequest(command);
      expect(protocol.clientMessageSchema.parse(request)).toEqual(request);
      expect(protocol.clientMessageSchema.safeParse({
        ...request, payload: { ...request.payload, actorId: 'account-2' },
      }).success).toBe(false);
      expect(protocol.clientMessageSchema.safeParse({
        ...request, payload: { ...request.payload, command: { ...command, actor: { kind: 'storyteller' } } },
      }).success).toBe(false);
    }
  });

  it.each([
    { type: 'castVote', seat: 1 },
    { type: 'nominate', nominee: -1 },
    { type: 'nominate', nominee: 21 },
    { type: 'nominate', nominee: 1.5 },
    { type: 'storytellerKill', target: 21 },
    { type: 'storytellerKill', target: 0 },
    { type: 'forceEnd', winner: 'good', reason: '' },
    { type: 'forceEnd', winner: 'neutral', reason: '平局' },
    { type: 'publicClaim', claim: { type: 'statement', text: '' } },
    { type: 'reviewDeclaration', id: '', actor: 1, day: 1, allow: true },
    { type: 'reviewDeclaration', id: 'statement-1', actor: 1, day: 1, allow: 'yes' },
    { type: 'reviewDeclaration', id: 'statement-1', allow: true },
    { type: 'reviewDeclaration', id: 'statement-1', actor: 0, day: 1, allow: true },
    { type: 'reviewDeclaration', id: 'statement-1', actor: 1, day: 0, allow: true },
    { type: 'publicClaim', intentId: '', claim: { type: 'statement', text: '声明' } },
    { type: 'publicClaim', claim: { type: 'roleGuess', guesses: [] } },
    { type: 'publicClaim', claim: { type: 'roleGuess', guesses: [{ target: 2, role: 'Imp' }] } },
    { type: 'publicClaim', claim: { type: 'custom', tag: '1goblin' } },
    { type: 'endDay', target: 2 },
  ])('rejects invalid commands: %j', (command) => {
    expect(protocol.clientMessageSchema.safeParse(gameRequest(command)).success).toBe(false);
  });

  it('keeps forceEnd and verdict reason bounds on the same code-point limit', () => {
    const atLimit = '😀'.repeat(128);
    const overLimit = '😀'.repeat(129);
    expect(protocol.gameActionSchema.safeParse({ type: 'forceEnd', winner: 'good', reason: atLimit }).success).toBe(true);
    expect(protocol.gameSchema.shape.verdict.safeParse({ winner: 'good', reason: atLimit }).success).toBe(true);

    expect(protocol.gameActionSchema.safeParse({ type: 'forceEnd', winner: 'good', reason: overLimit }).success).toBe(false);
    expect(protocol.gameSchema.shape.verdict.safeParse({ winner: 'good', reason: overLimit }).success).toBe(false);
  });
});

describe('AI settings contracts', () => {
  it('accepts entries that reference administrator presets and redacted responses', () => {
    const request = {
      entries: [
        { id: 'primary', presetId: 'preset-1', model: 'model-a', apiKey: 'sk-secret' },
        { presetId: 'preset_2', model: 'backup', apiKey: '' },
      ],
    };
    expect(protocol.updateAiSettingsRequestSchema.parse(request)).toEqual(request);
    const response = {
      entries: [{
        id: 'primary', presetId: 'preset-1', baseUrl: 'https://api.example.com/v1', model: 'model-a', hasKey: true,
        available: true, thinking: 'auto',
      }],
      updatedAt: null,
    };
    expect(protocol.aiSettingsResponseSchema.parse(response)).toEqual(response);
    // 预设不可用的条目仍随配置返回，只是 baseUrl 为空。
    expect(protocol.aiSettingsResponseSchema.parse({
      entries: [{
        id: 'primary', presetId: 'preset-1', baseUrl: null, model: 'model-a', hasKey: true, available: false, thinking: 'auto',
      }],
      updatedAt: null,
    })).toMatchObject({ entries: [{ available: false, baseUrl: null }] });
    expect(protocol.deleteAiSettingsResponseSchema.parse({ ok: true })).toEqual({ ok: true });
  });

  it('rejects arbitrary URLs, malformed preset ids, extra fields and more than five entries', () => {
    const valid = { presetId: 'preset-1', model: 'model-a', apiKey: 'sk-secret' };
    for (const presetId of ['', 'bad id', '../preset', 'x'.repeat(65)]) {
      expect(protocol.updateAiSettingsRequestSchema.safeParse({ entries: [{ ...valid, presetId }] }).success).toBe(false);
    }
    // 地址不能再由账号提交，即使格式合法也会因 strictObject 被拒绝。
    expect(protocol.updateAiSettingsRequestSchema.safeParse({
      entries: [{ ...valid, baseUrl: 'https://api.example.com/v1' }],
    }).success).toBe(false);
    expect(protocol.updateAiSettingsRequestSchema.safeParse({ entries: [{ ...valid, id: 'bad id' }] }).success).toBe(false);
    expect(protocol.updateAiSettingsRequestSchema.safeParse({ entries: [{ ...valid, extra: true }] }).success).toBe(false);
    expect(protocol.updateAiSettingsRequestSchema.safeParse({ entries: [] }).success).toBe(false);
    expect(protocol.updateAiSettingsRequestSchema.safeParse({
      entries: Array.from({ length: 6 }, (_, index) => ({ ...valid, id: `entry-${index}` })),
    }).success).toBe(false);
    expect(protocol.updateAiSettingsRequestSchema.safeParse({
      entries: [{ ...valid, id: 'same' }, { ...valid, id: 'same' }],
    }).success).toBe(false);
    expect(protocol.aiSettingsResponseSchema.safeParse({
      entries: [{
        id: 'primary', presetId: 'preset-1', baseUrl: 'https://api.example.com/v1', model: 'model-a',
        hasKey: true, available: true, apiKey: 'leak',
      }],
      updatedAt: 1000,
    }).success).toBe(false);
  });

  it('matches the accounts character rules for model and apiKey', () => {
    const entry = { presetId: 'preset-1', model: 'model-a', apiKey: 'sk' };
    const accepts = (model: string, apiKey: string) => protocol.updateAiSettingsRequestSchema
      .safeParse({ entries: [{ ...entry, model, apiKey }] }).success;

    // 首尾空白由 accounts 去掉，不应在网络层被拒绝。
    expect(accepts(' model-a ', ' sk ')).toBe(true);
    expect(accepts('', 'sk')).toBe(false);
    expect(accepts('   ', 'sk')).toBe(false);
    expect(accepts('model\u0000a', 'sk')).toBe(false);
    expect(accepts('model\u200ba', 'sk')).toBe(false);
    expect(accepts('model-a', 'sk\nsecret')).toBe(false);
    expect(accepts('model-a', 'sk\u202e')).toBe(false);
    expect(accepts('a'.repeat(101), 'sk')).toBe(false);
    expect(accepts('model-a', 'k'.repeat(513))).toBe(false);
  });

  it('normalizes visible preset names and rejects malformed or unsafe addresses', () => {
    const preset = { id: 'preset-1', name: 'Primary', baseUrl: 'https://api.example.com/v1' };
    expect(protocol.aiPresetSchema.parse(preset)).toEqual(preset);
    expect(protocol.aiPresetSchema.parse({ ...preset, docsUrl: 'https://docs.example.com/chat?lang=zh#models' }))
      .toMatchObject({ docsUrl: 'https://docs.example.com/chat?lang=zh#models' });
    expect(protocol.aiPresetListResponseSchema.parse({ presets: [preset] })).toEqual({ presets: [preset] });
    expect(protocol.aiPresetSchema.safeParse({ ...preset, name: '' }).success).toBe(false);
    expect(protocol.aiPresetSchema.safeParse({ ...preset, name: '名'.repeat(61) }).success).toBe(false);
    expect(protocol.aiPresetSchema.safeParse({ ...preset, id: 'bad id' }).success).toBe(false);

    expect(protocol.createAiPresetRequestSchema.parse({
      name: 'Primary', baseUrl: 'https://api.example.com/v1',
    })).toEqual({ name: 'Primary', baseUrl: 'https://api.example.com/v1' });
    expect(protocol.createAiPresetRequestSchema.safeParse({ name: 'Local', baseUrl: 'http://127.0.0.1:11434/v1' }).success).toBe(true);
    for (const baseUrl of [
      'ftp://api.example.com/v1', 'https://user:pass@api.example.com/v1', 'not a url',
      'https://api.example.com/v1?token=1', 'https://api.example.com/v1#fragment',
    ]) {
      expect(protocol.createAiPresetRequestSchema.safeParse({ name: 'Bad', baseUrl }).success).toBe(false);
    }
    expect(protocol.updateAiPresetRequestSchema.safeParse({}).success).toBe(false);
    expect(protocol.updateAiPresetRequestSchema.parse({ name: 'Renamed' })).toEqual({ name: 'Renamed' });
    expect(protocol.createAiPresetRequestSchema.parse({
      name: 'Primary', baseUrl: 'https://api.example.com/v1', docsUrl: 'https://docs.example.com/models',
    })).toEqual({ name: 'Primary', baseUrl: 'https://api.example.com/v1', docsUrl: 'https://docs.example.com/models' });
    expect(protocol.updateAiPresetRequestSchema.parse({ docsUrl: null })).toEqual({ docsUrl: null });
    for (const docsUrl of ['not a url', 'ftp://docs.example.com', 'https://user:pass@docs.example.com', `https://docs.example.com/${'a'.repeat(2048)}`]) {
      expect(protocol.createAiPresetRequestSchema.safeParse({ name: 'Bad', baseUrl: 'https://api.example.com/v1', docsUrl }).success).toBe(false);
    }
    const adminPreset = {
      ...preset, revision: 1, createdAt: 1000, updatedAt: 1000, disabledAt: null,
    };
    expect(protocol.adminAiPresetSchema.parse(adminPreset)).toEqual(adminPreset);
    expect(protocol.adminAiPresetSchema.safeParse({ ...adminPreset, revision: 0 }).success).toBe(false);
    expect(protocol.adminAiPresetSchema.safeParse({ ...adminPreset, revision: 1.5 }).success).toBe(false);
    expect(protocol.adminAiPresetSchema.parse({ ...adminPreset, disabledAt: 2000 }))
      .toMatchObject({ disabledAt: 2000 });
    expect(protocol.adminAiPresetListResponseSchema.parse({ presets: [adminPreset] })).toEqual({ presets: [adminPreset] });
    expect(protocol.aiPresetResponseSchema.parse({ preset: adminPreset })).toEqual({ preset: adminPreset });
    expect(protocol.deleteAiPresetResponseSchema.parse({ ok: true })).toEqual({ ok: true });
  });
});

describe('game error codes', () => {
  it.each([
    'room-started', 'wrong-room-key', 'join-cooldown', 'active-room',
    'game-already-started', 'game-not-started', 'invalid-game-setup', 'invalid-script',
    'invalid-player-count', 'invalid-role-assignment', 'unfilled-seats',
    'invalid-game-command', 'command-not-allowed', 'game-ended', 'wrong-phase', 'day-ended', 'decision-pending',
    'invalid-nomination', 'already-nominated', 'nominator-dead',
    'decision-not-found', 'invalid-decision-answer', 'decision-not-owner', 'decision-closed',
    'invalid-ai-settings', 'ai-settings-unavailable', 'ai-settings-unreadable',
    'invalid-ai-preset', 'ai-preset-not-found', 'ai-preset-limit-reached',
  ])('accepts %s as a stable error code', (code) => {
    expect(protocol.apiErrorCodeSchema.parse(code)).toBe(code);
  });
});

describe('admin contracts', () => {
  const adminRoom = {
    id: '123456', title: '今晚的钟楼', status: 'playing', hostId: 'account-1', hostDisplayName: '爱丽丝',
    storyteller: { kind: 'human', accountId: 'account-2' }, storytellerDisplayName: '鲍勃', seatCount: 5, memberLimit: 20,
    spectatorVisibility: 'public', memberCount: 5, occupiedSeats: 5, hasActiveGame: true,
    script: { id: 'trouble-brewing', name: '暗流涌动' }, version: 3, createdAt: 1000, updatedAt: 2000,
  };

  it('projects admin accounts with status but never the password hash', () => {
    const account = { ...profile, status: 'disabled' };
    expect(protocol.adminAccountSchema.parse(account)).toEqual(account);
    expect(protocol.adminAccountSchema.safeParse({ ...account, passwordHash: 'secret' }).success).toBe(false);
    expect(protocol.adminAccountSchema.safeParse({ ...account, role: 'owner' }).success).toBe(false);
    expect(protocol.adminAccountSchema.safeParse(profile).success).toBe(false);
    const page = { accounts: [account], total: 1 };
    expect(protocol.adminAccountListResponseSchema.parse(page)).toEqual(page);
    expect(protocol.updateAccountStatusRequestSchema.parse({ status: 'active' })).toEqual({ status: 'active' });
    expect(protocol.updateAccountStatusRequestSchema.safeParse({ status: 'active', actorId: 'account-9' }).success).toBe(false);
    expect(protocol.updateAccountEmailRequestSchema.parse({ email: 'a@qq.com' })).toEqual({ email: 'a@qq.com' });
    expect(protocol.updateAccountEmailRequestSchema.safeParse({ email: '' }).success).toBe(false);
    expect(protocol.updateAccountEmailRequestSchema.safeParse({ email: 'a@qq.com', actorId: 'account-9' }).success).toBe(false);
    expect(protocol.resetAccountPasswordRequestSchema.parse({ password: 'a long passphrase' })).toEqual({ password: 'a long passphrase' });
    expect(protocol.resetAccountPasswordRequestSchema.safeParse({ password: '' }).success).toBe(false);
    expect(protocol.resetAccountPasswordRequestSchema.safeParse({ password: 'x', targetId: 'account-9' }).success).toBe(false);
    expect(protocol.adminAccountResponseSchema.parse({ account })).toEqual({ account });
  });

  it('accepts admin list filters and rejects forged fields', () => {
    expect(protocol.adminAccountListRequestSchema.parse({
      query: 'alice', status: 'active', offset: 0, limit: 100,
    })).toEqual({ query: 'alice', status: 'active', offset: 0, limit: 100 });
    expect(protocol.adminAccountListRequestSchema.safeParse({ limit: 101 }).success).toBe(false);
    expect(protocol.adminAccountListRequestSchema.safeParse({ offset: -1 }).success).toBe(false);
    expect(protocol.adminAccountListRequestSchema.safeParse({ query: 'a'.repeat(65) }).success).toBe(false);
    expect(protocol.adminAccountListRequestSchema.safeParse({ actorId: 'account-9' }).success).toBe(false);
    expect(protocol.adminRoomListRequestSchema.parse({ status: 'closed' })).toEqual({ status: 'closed' });
    expect(protocol.adminRoomListRequestSchema.safeParse({ status: 'paused' }).success).toBe(false);
  });

  it('projects admin rooms without keys, bans or member details', () => {
    expect(protocol.adminRoomSchema.parse(adminRoom)).toEqual(adminRoom);
    expect(protocol.adminRoomSchema.parse({ ...adminRoom, status: 'closed', script: null, hostDisplayName: null }))
      .toMatchObject({ status: 'closed', script: null });
    for (const extra of [{ keyHash: 'secret' }, { bannedAccountIds: ['account-3'] }, { members: [] }, { rolePresets: {} }]) {
      expect(protocol.adminRoomSchema.safeParse({ ...adminRoom, ...extra }).success).toBe(false);
    }
    expect(protocol.adminRoomListResponseSchema.parse({ rooms: [adminRoom], total: 1 })).toMatchObject({ total: 1 });
    expect(protocol.adminRoomResponseSchema.parse({ room: adminRoom })).toEqual({ room: adminRoom });
  });

  it('projects invitation codes with raw counters and strict kinds', () => {
    const invitation = {
      id: 'invitation-1', code: 'ABCDEFGHJK', kind: 'usage', maxUses: 5, usedCount: 1,
      expiresAt: null, createdBy: 'account-1', createdAt: 1000, revokedAt: null,
    };
    expect(protocol.invitationCodeSchema.parse(invitation)).toEqual(invitation);
    expect(protocol.invitationCodeSchema.safeParse({ ...invitation, kind: 'forever' }).success).toBe(false);
    expect(protocol.invitationCodeSchema.safeParse({ ...invitation, code: 'ABC' }).success).toBe(false);
    expect(protocol.invitationCodeSchema.safeParse({ ...invitation, usedCount: -1 }).success).toBe(false);
    expect(protocol.invitationCodeResponseSchema.parse({ invitation })).toEqual({ invitation });
    expect(protocol.invitationCodeListResponseSchema.parse({ invitations: [invitation], total: 1 })).toMatchObject({ total: 1 });

    expect(protocol.createInvitationCodeRequestSchema.parse({ kind: 'usage', maxUses: 3 }))
      .toEqual({ kind: 'usage', maxUses: 3 });
    expect(protocol.createInvitationCodeRequestSchema.parse({ kind: 'time', expiresAt: 9000 }))
      .toEqual({ kind: 'time', expiresAt: 9000 });
    expect(protocol.createInvitationCodeRequestSchema.parse({ kind: 'permanent' })).toEqual({ kind: 'permanent' });
    expect(protocol.createInvitationCodeRequestSchema.safeParse({ kind: 'usage', maxUses: 0 }).success).toBe(false);
    expect(protocol.createInvitationCodeRequestSchema.safeParse({ kind: 'permanent', admin: true }).success).toBe(false);
    expect(protocol.invitationCodeListRequestSchema.safeParse({ limit: 101 }).success).toBe(false);
  });
});

describe('avatar frame contracts', () => {
  const frame = {
    id: 'frame-1', name: '金边', url: '/api/avatar-frames/frame-1/0123456789abcdef.png', disabled: false,
  };

  it('round-trips catalog entries and room member snapshots', () => {
    expect(protocol.avatarFrameSchema.parse(frame)).toEqual(frame);
    expect(protocol.avatarFrameListResponseSchema.parse({ frames: [frame, { ...frame, id: 'frame-2', disabled: true }] }))
      .toMatchObject({ frames: [{ disabled: false }, { disabled: true }] });
    expect(protocol.avatarFrameSchema.safeParse({ ...frame, extra: true }).success).toBe(false);
    expect(protocol.avatarFrameSchema.safeParse({ ...frame, url: '/api/avatar-frames/frame-1/not-a-version.png' }).success).toBe(false);
    expect(protocol.roomMemberSchema.parse({
      accountId: 'account-1', displayName: '爱丽丝', seat: null, joinedAt: 1000, avatarFrameId: 'frame-1', bubbleThemeId: 'theme-1',
    })).toMatchObject({ avatarFrameId: 'frame-1', bubbleThemeId: 'theme-1' });
  });

  it('accepts the account selection only with a known id or null', () => {
    expect(protocol.updateMyAvatarFrameRequestSchema.parse({ avatarFrameId: 'frame-1' })).toEqual({ avatarFrameId: 'frame-1' });
    expect(protocol.updateMyAvatarFrameRequestSchema.parse({ avatarFrameId: null })).toEqual({ avatarFrameId: null });
    expect(protocol.updateMyAvatarFrameRequestSchema.safeParse({}).success).toBe(false);
    expect(protocol.updateMyAvatarFrameRequestSchema.safeParse({ avatarFrameId: 'bad id!' }).success).toBe(false);
    expect(protocol.accountProfileSchema.parse({ ...profile, avatarFrameId: 'frame-1' }))
      .toMatchObject({ avatarFrameId: 'frame-1' });
    expect(protocol.accountProfileSchema.parse({ ...profile, avatarFrameId: null })).toMatchObject({ avatarFrameId: null });
  });

  it('projects admin frames with timestamps and caps upload names', () => {
    const adminFrame = { ...frame, createdAt: 1000, updatedAt: 2000, disabledAt: null };
    expect(protocol.adminAvatarFrameSchema.parse(adminFrame)).toEqual(adminFrame);
    expect(protocol.adminAvatarFrameListResponseSchema.parse({ frames: [adminFrame] })).toMatchObject({ frames: [{ id: 'frame-1' }] });
    expect(protocol.createAvatarFrameRequestSchema.safeParse({ name: '金边', image: 'data:image/png;base64,AAAA' }).success).toBe(true);
    expect(protocol.updateAvatarFrameRequestSchema.parse({ disabled: true })).toEqual({ disabled: true });
    expect(protocol.updateAvatarFrameRequestSchema.safeParse({}).success).toBe(false);
    expect(protocol.createAvatarFrameRequestSchema.safeParse({ name: 'x'.repeat(49), image: 'data:image/png;base64,AAAA' }).success).toBe(false);
  });

  it.each(['invalid-avatar-frame', 'avatar-frame-not-found', 'avatar-frame-disabled'])('accepts %s as a stable error code', (code) => {
    expect(protocol.apiErrorCodeSchema.parse(code)).toBe(code);
  });
});

describe('bubble theme contracts', () => {
  const theme = {
    id: 'theme-1', name: '暖白', url: '/api/bubble-themes/theme-1/0123456789abcdef.png',
    width: 325, height: 150, slice: { top: 50, right: 62, bottom: 40, left: 112 },
    scaleBp: 620, textColor: '#1f2933', disabled: false,
  };

  it('round-trips catalog entries and keeps geometry mandatory', () => {
    expect(protocol.bubbleThemeSchema.parse(theme)).toEqual(theme);
    expect(protocol.bubbleThemeListResponseSchema.parse({ themes: [theme, { ...theme, id: 'theme-2', disabled: true }] }))
      .toMatchObject({ themes: [{ disabled: false }, { disabled: true }] });
    expect(protocol.bubbleThemeSchema.safeParse({ ...theme, extra: true }).success).toBe(false);
    expect(protocol.bubbleThemeSchema.safeParse({ ...theme, url: '/api/bubble-themes/theme-1/0123456789abcdef.jpg' }).success).toBe(false);
    expect(protocol.bubbleThemeSchema.safeParse({ ...theme, textColor: '#FFFFFF' }).success).toBe(false);
    const { slice: _slice, ...withoutSlice } = theme;
    expect(protocol.bubbleThemeSchema.safeParse(withoutSlice).success).toBe(false);
  });

  it('accepts the account selection and projects it onto profiles', () => {
    const publicProfile = { id: 'account-1', username: 'alice', displayName: '爱丽丝', avatar: null, avatarFrameId: null, bubbleThemeId: null, createdAt: 1000 };
    expect(protocol.updateMyBubbleThemeRequestSchema.parse({ bubbleThemeId: 'theme-1' })).toEqual({ bubbleThemeId: 'theme-1' });
    expect(protocol.updateMyBubbleThemeRequestSchema.parse({ bubbleThemeId: null })).toEqual({ bubbleThemeId: null });
    expect(protocol.updateMyBubbleThemeRequestSchema.safeParse({}).success).toBe(false);
    expect(protocol.updateMyBubbleThemeRequestSchema.safeParse({ bubbleThemeId: 'bad id!' }).success).toBe(false);
    expect(protocol.accountProfileSchema.parse({ ...profile, bubbleThemeId: 'theme-1' }))
      .toMatchObject({ bubbleThemeId: 'theme-1' });
    const { bubbleThemeId: _theme, ...withoutTheme } = profile;
    expect(protocol.accountProfileSchema.parse(withoutTheme)).toMatchObject({ bubbleThemeId: null });
    expect(protocol.publicAccountProfileSchema.parse({ ...publicProfile, bubbleThemeId: 'theme-1' }))
      .toMatchObject({ bubbleThemeId: 'theme-1' });
  });

  it('projects admin themes and bounds upload inputs', () => {
    const adminTheme = { ...theme, createdAt: 1000, updatedAt: 2000, disabledAt: null };
    expect(protocol.adminBubbleThemeSchema.parse(adminTheme)).toEqual(adminTheme);
    expect(protocol.adminBubbleThemeListResponseSchema.parse({ themes: [adminTheme] }))
      .toMatchObject({ themes: [{ id: 'theme-1' }] });
    const create = { name: '暖白', image: 'data:image/webp;base64,AAAA', slice: theme.slice, scaleBp: 620, textColor: '#1F2933' };
    expect(protocol.createBubbleThemeRequestSchema.parse(create)).toEqual(create);
    expect(protocol.createBubbleThemeRequestSchema.safeParse({ ...create, image: 'data:image/gif;base64,AAAA' }).success).toBe(false);
    expect(protocol.createBubbleThemeRequestSchema.safeParse({ ...create, scaleBp: 0 }).success).toBe(false);
    expect(protocol.createBubbleThemeRequestSchema.safeParse({ ...create, scaleBp: 2_147_483_648 }).success).toBe(false);
    expect(protocol.createBubbleThemeRequestSchema.parse({ ...create, scaleBp: 2_147_483_647 }))
      .toMatchObject({ scaleBp: 2_147_483_647 });
    expect(protocol.createBubbleThemeRequestSchema.safeParse({ ...create, slice: { ...theme.slice, left: 2_147_483_648 } }).success).toBe(false);
    expect(protocol.bubbleThemeSchema.safeParse({ ...theme, width: 2_147_483_648 }).success).toBe(false);
    expect(protocol.createBubbleThemeRequestSchema.safeParse({ ...create, textColor: '#fff' }).success).toBe(false);
    expect(protocol.createBubbleThemeRequestSchema.safeParse({ ...create, name: 'x'.repeat(49) }).success).toBe(false);
    expect(protocol.updateBubbleThemeRequestSchema.parse({ disabled: true })).toEqual({ disabled: true });
    expect(protocol.updateBubbleThemeRequestSchema.safeParse({}).success).toBe(false);
    expect(protocol.replaceBubbleThemeImageRequestSchema.parse({ image: create.image })).toEqual({ image: create.image });
  });

  it.each(['invalid-bubble-theme', 'bubble-theme-not-found', 'bubble-theme-disabled'])('accepts %s as a stable error code', (code) => {
    expect(protocol.apiErrorCodeSchema.parse(code)).toBe(code);
  });
});
