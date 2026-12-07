import { apiErrorCodeSchema, type ApiError, type ApiErrorCode } from '@ticktale/protocol';

const messages: Partial<Record<ApiErrorCode, string>> = {
  'ai-model-unavailable': '请先在账号设置中配置可用的 AI 模型',
  'registration-disabled': '公开注册未开放，请向管理员获取邀请链接',
  'wrong-room-key': '房间密钥不正确', 'join-cooldown': '尝试过于频繁，请稍后重试',
  'captcha-invalid': '验证码错误', 'captcha-expired': '验证码已过期',
  'invalid-request': '请求格式无效', unauthenticated: '请重新登录', 'session-replaced': '账号已在其他地方登录，请重新登录',
  forbidden: '没有权限执行此操作', 'rate-limited': '操作过于频繁，请稍后再试', 'invalid-credentials': '用户名或密码错误',
  'invalid-username': '用户名须为 3 至 32 位小写字母、数字或下划线，以字母开头',
  'invalid-display-name': '昵称格式无效', 'invalid-password': '密码须为 8 至 128 位',
  'invalid-avatar': '头像格式或大小无效',
  'username-taken': '用户名已被使用', 'account-unavailable': '账号不可用',
  'invalid-email': '邮箱格式或服务商无效', 'email-taken': '邮箱已被使用',
  'invalid-invitation-config': '邀请码设置无效', 'invitation-required': '请填写邀请码',
  'invitation-invalid': '邀请码无效、已过期或已用完',
  'room-not-found': '房间不存在', 'room-closed': '房间当前不允许此操作', 'not-member': '请先加入房间',
  'room-full': '房间已满', banned: '无法加入此房间', 'active-room': '你已加入另一个未结束的房间，请先返回该房间',
  'invalid-seat': '座位无效', 'seat-occupied': '座位已有人',
  'role-conflict': '说书人不能占玩家座位', 'must-transfer-host': '请先转让房主',
  'must-transfer-storyteller': '请先转让说书人', 'version-conflict': '状态已更新，请重试',
  'invalid-room': '房间设置无效', 'game-busy': '当前操作尚未完成', 'game-not-started': '对局尚未开始',
  'invalid-player-count': '座位人数不符合剧本要求', 'invalid-game-setup': '角色配置未通过校验，请检查配比与预设',
  'unfilled-seats': '还有座位没有玩家', 'invalid-role-assignment': '角色预设不完整或重复',
  'invalid-game': '当前局面不允许此操作', 'invalid-decision': '决策已失效或答案无效', 'stale-vote': '本轮投票已结束',
  'invalid-friend-search': '搜索内容无效', 'invalid-friend-request': '好友申请内容无效',
  'cannot-add-self': '不能添加自己为好友', 'account-not-found': '账号不存在或不可用',
  'already-friends': '你们已经是好友', 'not-friends': '你们还不是好友',
  'friend-limit-reached': '好友数量已达上限', 'friend-request-exists': '已存在待处理的好友申请',
  'friend-request-limit-reached': '好友申请数量已达上限', 'friend-request-not-found': '好友申请不存在或已处理',
  'no-active-room': '你当前没有可邀请的房间', 'invitation-not-found': '邀请或邀请码不存在或已处理',
  'invitation-limit-reached': '邀请数量已达上限',
  'invitation-not-available': '该房间当前无法接受邀请',
  'game-record-not-found': '对局记录不存在或已不在保留范围内',
  'game-record-forbidden': '完整对局日志仅对局参与者可查看',
  'favorite-limit-reached': '收藏数量已达上限，请先取消一条收藏',
  'invalid-ai-settings': 'AI 模型配置无效',
  'ai-settings-unavailable': '服务器尚未配置凭据加密密钥，暂时无法保存或读取 AI 模型配置',
  'ai-settings-unreadable': 'AI 配置已失效，请重新填写或清空',
  'invalid-ai-preset': 'AI 预设配置无效，请检查名称与地址',
  'ai-preset-not-found': 'AI 预设不存在',
  'ai-preset-limit-reached': 'AI 预设数量已达上限',
  'invalid-avatar-frame': '头像框素材格式或大小无效',
  'avatar-frame-not-found': '头像框素材不存在或已删除',
  'avatar-frame-disabled': '该头像框已停用，请选择其他头像框',
  'invalid-bubble-theme': '聊天气泡主题格式或尺寸无效',
  'bubble-theme-not-found': '聊天气泡主题不存在或已删除',
  'bubble-theme-disabled': '该聊天气泡主题已停用，请选择其他主题',
  'invalid-card-back': '牌背素材格式或尺寸无效',
  'card-back-not-found': '牌背素材不存在或已删除',
  'card-back-disabled': '该牌背已停用，请选择其他牌背',
  'invalid-script': '剧本格式无效',
  'script-not-found': '剧本不存在或已删除',
  'script-forbidden': '没有权限操作该剧本',
  'script-limit-reached': '剧本数量已达上限',
};

/** Never forward domain messages, database failures, stack traces or submitted input. */
export function publicError(error: unknown): ApiError {
  const candidate = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  const parsed = apiErrorCodeSchema.safeParse(candidate);
  const code = parsed.success ? parsed.data : 'internal-error';
  const retry = error && typeof error === 'object' && 'retryAfterMs' in error ? error.retryAfterMs : undefined;
  return { code, message: messages[code] ?? '服务器暂时无法完成请求', ...(typeof retry === 'number' && Number.isSafeInteger(retry) && retry >= 0 ? { retryAfterMs: retry } : {}) };
}
